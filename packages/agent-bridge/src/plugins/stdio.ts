import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import type { PluginDescriptor } from '../protocol.js';
import {
  pluginError,
  type Plugin,
  type PluginInvocationContext,
  type PluginOutcome,
} from './types.js';

export interface StdioPluginOptions {
  id: string;
  packageName: string;
  version?: string;
  pluginDir?: string;
  bridgeVersion?: string;
  options?: Record<string, unknown>;
  node?: string;
  timeoutMs?: number;
  maxConcurrent?: number;
  log?: (line: string) => void;
}

interface PluginManifest {
  name?: string;
  version?: string;
  agentBridge?: {
    id?: string;
    protocolVersion?: number;
    entry?: string;
    minBridgeVersion?: string;
  };
}

export interface PluginPackageInfo {
  root: string;
  entry: string;
  manifest: PluginManifest;
  packageJson: string;
  entrySha256: string;
}

const DEFAULT_TIMEOUT_MS = 300_000;
const MAX_TIMEOUT_MS = 1_800_000;
const READY_TIMEOUT_MS = 8_000;
const MAX_MESSAGE_BYTES = 1024 * 1024;
const MAX_RESTARTS = 3;

function expandHome(value: string): string {
  if (value === '~') return homedir();
  if (value.startsWith('~/') || value.startsWith('~\\')) {
    return join(homedir(), value.slice(2));
  }
  return value;
}

function pluginRoot(): string {
  return join(homedir(), '.agent-bridge', 'plugins');
}

function findPackageJson(start: string): string | null {
  let dir = start;
  for (;;) {
    const candidate = join(dir, 'package.json');
    if (existsSync(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

export function inspectPluginPackage(opts: StdioPluginOptions): PluginPackageInfo {
  const requireFrom = createRequire(
    join(resolve(expandHome(opts.pluginDir ?? pluginRoot())), 'noop.js'),
  );
  let packageJson: string | null = null;
  try {
    packageJson = requireFrom.resolve(`${opts.packageName}/package.json`);
  } catch {
    try {
      packageJson = findPackageJson(requireFrom.resolve(opts.packageName));
    } catch {
      throw new Error(`找不到插件包：${opts.packageName}`);
    }
  }
  if (!packageJson) throw new Error(`找不到插件包：${opts.packageName}`);
  const manifest = JSON.parse(readFileSync(packageJson, 'utf8')) as PluginManifest;
  const meta = manifest.agentBridge;
  if (!meta?.id || !meta.entry || meta.protocolVersion !== 1) {
    throw new Error(`插件 ${opts.packageName} 缺少 agentBridge 清单或不支持 protocolVersion=1`);
  }
  if (meta.id !== opts.id) {
    throw new Error(`插件清单 id=${meta.id} 与配置 id=${opts.id} 不一致`);
  }
  if (opts.version && manifest.version !== opts.version) {
    throw new Error(
      `插件版本不匹配：配置 ${opts.version}，实际 ${manifest.version ?? 'unknown'}`,
    );
  }
  if (meta.minBridgeVersion && opts.bridgeVersion) {
    if (compareVersion(opts.bridgeVersion, meta.minBridgeVersion) < 0) {
      throw new Error(
        `插件需要 bridge >= ${meta.minBridgeVersion}，当前 ${opts.bridgeVersion}`,
      );
    }
  }
  const root = dirname(packageJson);
  const entry = resolve(root, meta.entry);
  if (!existsSync(entry)) throw new Error(`插件入口不存在：${entry}`);
  const entrySha256 = createHash('sha256').update(readFileSync(entry)).digest('hex');
  return { root, entry, manifest, packageJson, entrySha256 };
}

function compareVersion(left: string, right: string): number {
  const a = left.split('.').map((item) => Number.parseInt(item, 10) || 0);
  const b = right.split('.').map((item) => Number.parseInt(item, 10) || 0);
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function pluginEnv(id: string): NodeJS.ProcessEnv {
  const keep = [
    'PATH',
    'HOME',
    'USERPROFILE',
    'SystemRoot',
    'ComSpec',
    'PATHEXT',
    'TEMP',
    'TMP',
    'APPDATA',
    'LOCALAPPDATA',
    'LANG',
    'LC_ALL',
  ];
  const env: NodeJS.ProcessEnv = {};
  for (const key of keep) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }
  env['AGENT_BRIDGE_PLUGIN_ID'] = id;
  return env;
}

interface Pending {
  resolve: (outcome: PluginOutcome) => void;
  timer: NodeJS.Timeout;
}

export function createStdioPlugin(opts: StdioPluginOptions): Plugin {
  const resolved = inspectPluginPackage(opts);
  const node = opts.node ? expandHome(opts.node) : process.execPath;
  const defaultTimeout = Math.max(
    5_000,
    Math.min(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS, MAX_TIMEOUT_MS),
  );
  const maxConcurrent = Math.max(1, Math.min(opts.maxConcurrent ?? 1, 8));

  let child: ChildProcessWithoutNullStreams | null = null;
  let descriptor: PluginDescriptor | null = null;
  let starting: Promise<void> | null = null;
  let closing = false;
  let active = 0;
  let restarts = 0;
  const waiters: Array<() => void> = [];
  const pending = new Map<string, Pending>();
  let readyWaiter:
    | { resolve: () => void; reject: (error: Error) => void; timer: NodeJS.Timeout }
    | null = null;

  const withSlot = async <T>(fn: () => Promise<T>): Promise<T> => {
    if (active >= maxConcurrent) await new Promise<void>((resolveSlot) => waiters.push(resolveSlot));
    active += 1;
    try {
      return await fn();
    } finally {
      active -= 1;
      waiters.shift()?.();
    }
  };

  const failPending = (message: string): void => {
    for (const [requestId, entry] of pending) {
      clearTimeout(entry.timer);
      pending.delete(requestId);
      entry.resolve(pluginError('plugin_crashed', message));
    }
    if (readyWaiter) {
      clearTimeout(readyWaiter.timer);
      readyWaiter.reject(new Error(message));
      readyWaiter = null;
    }
  };

  const handleLine = (line: string): void => {
    if (!line.trim()) return;
    if (Buffer.byteLength(line, 'utf8') > MAX_MESSAGE_BYTES) {
      opts.log?.(`[plugin:${opts.id}] 消息超过 1 MiB，已忽略`);
      return;
    }
    let message: Record<string, unknown>;
    try {
      message = JSON.parse(line) as Record<string, unknown>;
    } catch {
      opts.log?.(`[plugin:${opts.id}] 非 JSON 输出：${line.slice(0, 200)}`);
      return;
    }
    const type = message['type'];
    if (type === 'ready') {
      const readyDescriptor = message['descriptor'];
      if (!readyDescriptor || typeof readyDescriptor !== 'object' || Array.isArray(readyDescriptor)) {
        failPending('插件 ready 缺少 descriptor');
        return;
      }
      const record = readyDescriptor as Record<string, unknown>;
      const methods = Array.isArray(record['methods'])
        ? record['methods'].filter((item): item is string => typeof item === 'string')
        : [];
      const scopes =
        record['scopes'] && typeof record['scopes'] === 'object' && !Array.isArray(record['scopes'])
          ? Object.fromEntries(
              Object.entries(record['scopes'] as Record<string, unknown>).filter(
                (entry): entry is [string, string] => typeof entry[1] === 'string',
              ),
            )
          : {};
      if (message['id'] !== opts.id || methods.length === 0) {
        failPending('插件 ready 校验失败');
        return;
      }
      descriptor = {
        id: opts.id,
        version:
          typeof message['version'] === 'number'
            ? message['version']
            : Number.parseInt(String(resolved.manifest.version ?? '1'), 10) || 1,
        methods,
        protocolVersion: 1,
        scopes,
      };
      opts.log?.(
        `[plugin:${opts.id}] ready v${descriptor.version} methods=${methods.length}`,
      );
      if (readyWaiter) {
        clearTimeout(readyWaiter.timer);
        readyWaiter.resolve();
        readyWaiter = null;
      }
      return;
    }
    if (type === 'result') {
      const requestId = message['requestId'];
      if (typeof requestId !== 'string') return;
      const entry = pending.get(requestId);
      if (!entry) return;
      pending.delete(requestId);
      clearTimeout(entry.timer);
      const error = message['error'];
      entry.resolve({
        ok: message['ok'] === true,
        ...(message['result'] !== undefined ? { result: message['result'] } : {}),
        ...(error && typeof error === 'object' && !Array.isArray(error)
          ? {
              error: {
                code:
                  typeof (error as Record<string, unknown>)['code'] === 'string'
                    ? ((error as Record<string, unknown>)['code'] as string)
                    : 'plugin_error',
                message:
                  typeof (error as Record<string, unknown>)['message'] === 'string'
                    ? ((error as Record<string, unknown>)['message'] as string)
                    : '插件执行失败',
                retryable: (error as Record<string, unknown>)['retryable'] === true,
              },
            }
          : {}),
      });
    }
  };

  const start = (): Promise<void> => {
    if (descriptor) return Promise.resolve();
    if (starting) return starting;
    if (restarts >= MAX_RESTARTS) {
      return Promise.reject(new Error('插件连续启动失败，已标记不可用'));
    }
    starting = new Promise<void>((resolveStart, rejectStart) => {
      const proc = spawn(node, [resolved.entry], {
        cwd: resolved.root,
        env: pluginEnv(opts.id),
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      });
      child = proc;
      const reader = createInterface({ input: proc.stdout, crlfDelay: Infinity });
      reader.on('line', handleLine);
      proc.stderr.on('data', (data) => {
        opts.log?.(`[plugin:${opts.id}] ${String(data).trimEnd()}`);
      });
      proc.on('error', (error) => {
        failPending(`插件进程错误：${error.message}`);
        rejectStart(error);
      });
      proc.on('exit', (code, signal) => {
        reader.close();
        child = null;
        descriptor = null;
        starting = null;
        failPending(`插件进程退出 code=${code ?? 'null'} signal=${signal ?? 'null'}`);
        if (!closing) restarts += 1;
      });
      const timer = setTimeout(() => {
        readyWaiter = null;
        proc.kill();
        rejectStart(new Error('插件 ready 超时'));
      }, READY_TIMEOUT_MS);
      timer.unref();
      readyWaiter = {
        timer,
        resolve: () => {
          restarts = 0;
          resolveStart();
        },
        reject: (error) => {
          clearTimeout(timer);
          rejectStart(error);
        },
      };
      proc.stdin.write(
        `${JSON.stringify({
          type: 'init',
          protocolVersion: 1,
          bridgeVersion: opts.bridgeVersion ?? 'unknown',
          pluginId: opts.id,
          options: opts.options ?? {},
        })}\n`,
      );
    }).catch((error) => {
      starting = null;
      throw error;
    });
    return starting;
  };

  return {
    start,
    get descriptor(): PluginDescriptor {
      return (
        descriptor ?? {
          id: opts.id,
          version: Number.parseInt(String(resolved.manifest.version ?? '1'), 10) || 1,
          methods: [],
          protocolVersion: 1,
          scopes: {},
        }
      );
    },
    async invoke(
      command,
      context: PluginInvocationContext,
    ): Promise<PluginOutcome> {
      try {
        await start();
      } catch (error) {
        return pluginError('plugin_unavailable', (error as Error).message);
      }
      if (!descriptor || !child) {
        return pluginError('plugin_unavailable', '插件尚未就绪');
      }
      if (!descriptor.methods.includes(command.pluginMethod)) {
        return pluginError('method_not_supported', `插件未声明方法：${command.pluginMethod}`);
      }
      const timeout = Math.max(
        5_000,
        Math.min(context.timeoutMs || defaultTimeout, MAX_TIMEOUT_MS),
      );
      return withSlot(
        () =>
          new Promise<PluginOutcome>((resolveOutcome) => {
            const requestId = command.requestId;
            const timer = setTimeout(() => {
              pending.delete(requestId);
              resolveOutcome(pluginError('plugin_timeout', '插件执行超时'));
            }, timeout);
            timer.unref();
            pending.set(requestId, { resolve: resolveOutcome, timer });
            try {
              child?.stdin.write(
                `${JSON.stringify({
                  type: 'invoke',
                  requestId,
                  method: command.pluginMethod,
                  params: command.params ?? {},
                  timeoutMs: timeout,
                  context: {
                    requestedBy: context.requestedBy,
                    purpose: context.purpose,
                    grantedScopes: context.grantedScopes,
                  },
                })}\n`,
              );
            } catch (error) {
              clearTimeout(timer);
              pending.delete(requestId);
              resolveOutcome(pluginError('plugin_crashed', (error as Error).message));
            }
          }),
      );
    },
    async close(): Promise<void> {
      closing = true;
      if (child) {
        try {
          child.stdin.write(`${JSON.stringify({ type: 'shutdown' })}\n`);
        } catch {
          /* ignore */
        }
        await new Promise<void>((resolveClose) => {
          const timer = setTimeout(() => {
            child?.kill();
            resolveClose();
          }, 1_000);
          timer.unref();
          child?.once('exit', () => {
            clearTimeout(timer);
            resolveClose();
          });
        });
      }
    },
  };
}
