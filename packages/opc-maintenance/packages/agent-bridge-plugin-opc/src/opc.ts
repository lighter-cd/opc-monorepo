import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';

export const PLUGIN_ID = 'opc';
export const METHOD_SCOPES: Record<string, string> = {
  'capabilities.status': 'device:read',
  'capabilities.install': 'device:maintain',
  'capabilities.rollback': 'device:maintain',
  'projects.scan': 'device:read',
  'projects.profile': 'device:read',
  // dry-run 只读；apply 在 invoke 内要求 device:maintain
  'projects.forget': 'device:read',
};

export const METHODS = Object.keys(METHOD_SCOPES);

export interface OpcPluginOptions {
  maintainerDir: string;
  packDir?: string;
  node?: string;
  allowApplyForget?: boolean;
  timeoutMs?: number;
}

export interface OpcOutcome {
  ok: boolean;
  result?: unknown;
  error?: { code: string; message: string; retryable?: boolean };
}

export interface InvokeContext {
  requestedBy?: string;
  purpose?: string;
  grantedScopes: string[];
}

interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

function expandHome(value: string): string {
  if (value === '~') return homedir();
  if (value.startsWith('~/') || value.startsWith('~\\')) return join(homedir(), value.slice(2));
  return value;
}

function requireString(params: Record<string, unknown>, key: string): string {
  const value = params[key];
  if (typeof value !== 'string' || value.trim() === '') throw new Error(`${key} 必须是非空字符串`);
  return value;
}

function optionalString(
  params: Record<string, unknown>,
  key: string,
): string | undefined {
  const value = params[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.trim() === '') throw new Error(`${key} 必须是非空字符串`);
  return value;
}

function optionalBool(params: Record<string, unknown>, key: string): boolean | undefined {
  const value = params[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'boolean') throw new Error(`${key} 必须是布尔值`);
  return value;
}

function optionalNumber(
  params: Record<string, unknown>,
  key: string,
  min: number,
  max: number,
): number | undefined {
  const value = params[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new Error(`${key} 必须是 ${min}..${max} 的数字`);
  }
  return Math.floor(value);
}

function stringArray(params: Record<string, unknown>, key: string, required = false): string[] {
  const value = params[key];
  if (value === undefined) {
    if (required) throw new Error(`${key} 必填`);
    return [];
  }
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string' || !item.trim())) {
    throw new Error(`${key} 必须是非空字符串数组`);
  }
  return value as string[];
}

function absolutePath(value: string, key: string): string {
  if (value.includes('\0')) throw new Error(`${key} 包含 NUL`);
  if (!isAbsolute(value)) throw new Error(`${key} 必须是绝对路径`);
  return resolve(value);
}

function parseScope(params: Record<string, unknown>, fallback = 'auto'): string {
  const scope = optionalString(params, 'scope') ?? fallback;
  if (!['auto', 'global', 'project'].includes(scope)) throw new Error('scope 非法');
  return scope;
}

function assertAllowedKeys(params: Record<string, unknown>, allowed: string[]): void {
  const set = new Set(allowed);
  for (const key of Object.keys(params)) {
    if (!set.has(key)) throw new Error(`未知参数：${key}`);
  }
}

function pluginError(code: string, message: string, retryable = false): OpcOutcome {
  return { ok: false, error: { code, message, retryable } };
}

function parseEnvelope(stdout: string): OpcOutcome {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout) as unknown;
  } catch {
    return pluginError('internal', '维护工具未返回有效 JSON');
  }
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const record = parsed as Record<string, unknown>;
    if (record['ok'] === false) {
      const error = record['error'];
      const detail =
        error && typeof error === 'object' && !Array.isArray(error)
          ? (error as Record<string, unknown>)
          : {};
      return pluginError(
        typeof detail['code'] === 'string' ? detail['code'] : 'internal',
        typeof detail['message'] === 'string' ? detail['message'] : '维护命令失败',
        detail['retryable'] === true,
      );
    }
    if (record['ok'] === true && Object.hasOwn(record, 'result')) {
      return { ok: true, result: record['result'] };
    }
  }
  return { ok: true, result: parsed };
}

function parseDeploy(stdout: string, stderr: string, code: number): OpcOutcome {
  const events: Array<Record<string, unknown>> = [];
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.startsWith('OPC_DEPLOY ')) continue;
    try {
      const value = JSON.parse(line.slice('OPC_DEPLOY '.length)) as unknown;
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        events.push(value as Record<string, unknown>);
      }
    } catch {
      /* ignore */
    }
  }
  const fail = events.find((event) => event['phase'] === 'fail');
  if (fail) {
    return pluginError(
      typeof fail['errorCode'] === 'string' ? fail['errorCode'] : 'internal',
      typeof fail['message'] === 'string' ? fail['message'] : '安装失败',
    );
  }
  const done = events.find((event) => event['phase'] === 'done' && event['ok'] === true);
  if (!done) {
    for (const line of stdout.trim().split(/\r?\n/).reverse()) {
      if (!line || line.startsWith('OPC_DEPLOY ')) continue;
      try {
        const parsed = JSON.parse(line) as {
          ok?: unknown;
          error?: { code?: unknown; message?: unknown };
        };
        if (parsed.ok === false && parsed.error) {
          return pluginError(
            typeof parsed.error.code === 'string' ? parsed.error.code : 'internal',
            typeof parsed.error.message === 'string' ? parsed.error.message : '安装失败',
          );
        }
      } catch {
        /* ignore */
      }
    }
    return pluginError('internal', stderr.trim() || `进程退出码 ${code}`);
  }
  const start = events.find((event) => event['phase'] === 'start');
  const release = events.find((event) => event['phase'] === 'release');
  const install = events.find((event) => event['phase'] === 'install');
  const warn = events.find((event) => event['phase'] === 'warn');
  return {
    ok: true,
    result: {
      ok: true,
      scope: start?.['scope'],
      release: start?.['release'],
      commit: start?.['ref'],
      releaseDir: release?.['releaseDir'],
      targets: install?.['targets'],
      cli: install?.['cli'],
      warnings: Array.isArray(warn?.['warnings']) ? warn['warnings'] : [],
      lines: events,
    },
  };
}

export function normalizeOptions(raw: Record<string, unknown>): OpcPluginOptions {
  const maintainerDir = raw['maintainerDir'] ?? raw['maintainer_dir'];
  if (typeof maintainerDir !== 'string' || maintainerDir.trim() === '') {
    throw new Error('options.maintainer_dir 必填');
  }
  const packDir = raw['packDir'] ?? raw['pack_dir'];
  const node = raw['node'];
  return {
    maintainerDir: resolve(expandHome(maintainerDir)),
    ...(typeof packDir === 'string' && packDir ? { packDir: resolve(expandHome(packDir)) } : {}),
    ...(typeof node === 'string' && node ? { node: expandHome(node) } : {}),
    allowApplyForget: raw['allowApplyForget'] === true || raw['allow_apply_forget'] === true,
    ...(typeof raw['timeoutMs'] === 'number'
      ? { timeoutMs: raw['timeoutMs'] }
      : typeof raw['timeout_ms'] === 'number'
        ? { timeoutMs: raw['timeout_ms'] }
        : {}),
  };
}

export function createOpcMethods(options: OpcPluginOptions) {
  const node = options.node ?? process.execPath;
  const entry = join(options.maintainerDir, 'dist', 'cli', 'opc-maintain.js');
  const defaultTimeout = Math.max(5_000, Math.min(options.timeoutMs ?? 300_000, 1_800_000));

  const run = (args: string[], timeout: number, env: Record<string, string> = {}) =>
    new Promise<RunResult>((resolvePromise) => {
      execFile(
        node,
        args,
        {
          cwd: options.maintainerDir,
          timeout,
          maxBuffer: 4 * 1024 * 1024,
          windowsHide: true,
          env: { ...process.env, ...env },
        },
        (error, stdout, stderr) => {
          const timedOut = Boolean(
            error && (error as NodeJS.ErrnoException & { killed?: boolean }).killed,
          );
          const code =
            typeof (error as { code?: unknown } | null)?.code === 'number'
              ? Number((error as { code: number }).code)
              : error
                ? 1
                : 0;
          resolvePromise({
            code,
            stdout: String(stdout ?? ''),
            stderr: String(stderr ?? ''),
            timedOut,
          });
        },
      );
    });

  const invoke = async (
    method: string,
    params: Record<string, unknown>,
    context: InvokeContext,
  ): Promise<OpcOutcome> => {
    if (!existsSync(entry)) {
      return pluginError('plugin_unavailable', `维护工具入口不存在：${entry}`);
    }
    const timeout = Math.max(5_000, Math.min(defaultTimeout, 1_800_000));
    try {
      const packArgs = options.packDir ? ['--pack', options.packDir] : [];
      let args: string[];
      let env: Record<string, string> = {};
      if (method === 'capabilities.status') {
        assertAllowedKeys(params, ['scope', 'project']);
        const scope = parseScope(params);
        const project = optionalString(params, 'project');
        if (project && !isAbsolute(project)) throw new Error('project 必须是绝对路径');
        args = [entry, 'status', '--json', '--scope', scope, ...(project ? ['--project', project] : [])];
      } else if (method === 'capabilities.install') {
        assertAllowedKeys(params, [
          'ref',
          'commit',
          'scope',
          'project',
          'targets',
          'force',
          'profile',
          'capabilities',
          'locale',
        ]);
        const ref = requireString(params, 'ref');
        if (ref === 'latest') throw new Error('ref 不允许 latest');
        const commit = requireString(params, 'commit');
        if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error('commit 必须是 40 位小写十六进制');
        if (!options.packDir) throw new Error('options.pack_dir 未配置');
        const scope = parseScope(params, 'auto');
        const project = optionalString(params, 'project');
        if (project && !isAbsolute(project)) throw new Error('project 必须是绝对路径');
        const targets = optionalString(params, 'targets') ?? 'auto';
        const profile = optionalString(params, 'profile');
        const capabilities = stringArray(params, 'capabilities');
        const locale = optionalString(params, 'locale');
        if (locale && locale !== 'zh-cn' && locale !== 'en') {
          throw new Error('locale 必须是 zh-cn 或 en');
        }
        args = [
          entry,
          'install',
          '--pack',
          options.packDir,
          '--ref',
          ref,
          '--commit',
          commit,
          '--scope',
          scope,
          '--targets',
          targets,
          '--jsonl',
          ...(project ? ['--project', project] : []),
          ...(profile ? ['--profile', profile] : []),
          ...(capabilities.length > 0 ? ['--capabilities', capabilities.join(',')] : []),
          ...(locale ? ['--locale', locale] : []),
          ...(optionalBool(params, 'force') ? ['--force'] : []),
        ];
      } else if (method === 'capabilities.rollback') {
        assertAllowedKeys(params, ['to', 'scope', 'project']);
        const scope = parseScope(params);
        const project = optionalString(params, 'project');
        if (project && !isAbsolute(project)) throw new Error('project 必须是绝对路径');
        const to = optionalString(params, 'to');
        args = [
          entry,
          'rollback',
          ...(to ? ['--to', to] : []),
          '--scope',
          scope,
          ...(project ? ['--project', project] : []),
          '--jsonl',
        ];
      } else if (method === 'projects.scan') {
        assertAllowedKeys(params, ['roots', 'maxProjects', 'timeoutMs']);
        const roots = stringArray(params, 'roots').map((root) => absolutePath(root, 'roots'));
        const maxProjects = optionalNumber(params, 'maxProjects', 1, 5_000);
        const scanTimeout = optionalNumber(params, 'timeoutMs', 500, 120_000);
        args = [
          entry,
          'scan',
          ...packArgs,
          '--json',
          ...roots.flatMap((root) => ['--roots', root]),
          ...(maxProjects !== undefined ? ['--max-projects', String(maxProjects)] : []),
          ...(scanTimeout !== undefined ? ['--timeout-ms', String(scanTimeout)] : []),
        ];
      } else if (method === 'projects.profile') {
        assertAllowedKeys(params, ['project']);
        const project = requireString(params, 'project');
        if (!isAbsolute(project)) throw new Error('project 必须是绝对路径');
        args = [
          entry,
          'profile',
          '--project',
          project,
          ...packArgs,
          '--json',
        ];
      } else if (method === 'projects.forget') {
        assertAllowedKeys(params, ['paths', 'sources', 'apply', 'backupDir']);
        const paths = stringArray(params, 'paths', true).map((path) => absolutePath(path, 'paths'));
        const sources = stringArray(params, 'sources');
        const apply = optionalBool(params, 'apply') === true;
        if (apply && !options.allowApplyForget) {
          return pluginError('permission_denied', 'projects.forget apply 未在本地启用');
        }
        if (apply && !context.grantedScopes.includes('device:maintain')) {
          return pluginError('permission_denied', 'projects.forget apply 需要 device:maintain');
        }
        const backupDir = optionalString(params, 'backupDir');
        args = [
          entry,
          'forget',
          ...paths.flatMap((path) => ['--path', path]),
          ...(sources.length > 0 ? ['--source', sources.join(',')] : ['--source', 'all']),
          ...(apply ? ['--apply'] : []),
          ...(backupDir ? ['--backup-dir', backupDir] : []),
          '--json',
        ];
        env = { OPC_ALLOW_APPLY_FORGET: apply && options.allowApplyForget ? '1' : '0' };
      } else {
        return pluginError('method_not_supported', `不支持的方法：${method}`);
      }

      const result = await run(args, timeout, env);
      if (result.timedOut) return pluginError('timeout', '维护命令超时');
      if (method === 'capabilities.install' || method === 'capabilities.rollback') {
        return parseDeploy(result.stdout, result.stderr, result.code);
      }
      const outcome = parseEnvelope(result.stdout);
      if (!outcome.ok) return outcome;
      if (result.code !== 0) {
        return pluginError('internal', result.stderr.trim() || `进程退出码 ${result.code}`);
      }
      return outcome;
    } catch (error) {
      return pluginError('invalid_request', (error as Error).message);
    }
  };

  return { invoke };
}
