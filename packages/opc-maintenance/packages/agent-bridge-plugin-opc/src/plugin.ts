#!/usr/bin/env node
import { createInterface } from 'node:readline';
import {
  createOpcMethods,
  METHOD_SCOPES,
  METHODS,
  normalizeOptions,
  PLUGIN_ID,
  type InvokeContext,
  type OpcPluginOptions,
} from './opc.js';

interface InitMessage {
  type: 'init';
  protocolVersion: number;
  bridgeVersion: string;
  pluginId: string;
  options?: Record<string, unknown>;
}

interface InvokeMessage {
  type: 'invoke';
  requestId: string;
  method: string;
  params?: Record<string, unknown>;
  timeoutMs?: number;
  context?: InvokeContext;
}

function send(message: unknown): void {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function log(message: string): void {
  process.stderr.write(`[opc-plugin] ${message}\n`);
}

let methods: ReturnType<typeof createOpcMethods> | null = null;
let options: OpcPluginOptions | null = null;

function handleInit(message: InitMessage): boolean {
  if (message.protocolVersion !== 1) {
    log(`不支持的插件协议版本：${message.protocolVersion}`);
    return false;
  }
  if (message.pluginId !== PLUGIN_ID) {
    log(`配置插件 id=${message.pluginId} 与包 id=${PLUGIN_ID} 不一致`);
    return false;
  }
  try {
    options = normalizeOptions(message.options ?? {});
    methods = createOpcMethods(options);
  } catch (error) {
    log((error as Error).message);
    return false;
  }
  send({
    type: 'ready',
    id: PLUGIN_ID,
    version: 1,
    descriptor: {
      methods: METHODS,
      scopes: METHOD_SCOPES,
    },
  });
  log(`ready (maintainer=${options.maintainerDir})`);
  return true;
}

async function handleInvoke(message: InvokeMessage): Promise<void> {
  if (!methods) {
    send({
      type: 'result',
      requestId: message.requestId,
      ok: false,
      error: { code: 'plugin_unavailable', message: '插件尚未初始化' },
    });
    return;
  }
  const outcome = await methods.invoke(
    message.method,
    message.params ?? {},
    {
      requestedBy: message.context?.requestedBy,
      purpose: message.context?.purpose,
      grantedScopes: message.context?.grantedScopes ?? [],
    },
  );
  send({
    type: 'result',
    requestId: message.requestId,
    ok: outcome.ok,
    ...(outcome.result !== undefined ? { result: outcome.result } : {}),
    ...(outcome.error ? { error: outcome.error } : {}),
  });
}

const reader = createInterface({ input: process.stdin, crlfDelay: Infinity });
let pending: Promise<void> = Promise.resolve();
let initialized = false;

reader.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  pending = pending.then(async () => {
    let message: Record<string, unknown>;
    try {
      message = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      log('收到非 JSON 输入');
      return;
    }
    const type = message['type'];
    if (type === 'init') {
      initialized = handleInit(message as unknown as InitMessage);
      if (!initialized) process.exit(2);
      return;
    }
    if (type === 'invoke') {
      if (!initialized) {
        send({
          type: 'result',
          requestId: String(message['requestId'] ?? ''),
          ok: false,
          error: { code: 'plugin_unavailable', message: '插件尚未初始化' },
        });
        return;
      }
      await handleInvoke(message as unknown as InvokeMessage);
      return;
    }
    if (type === 'shutdown') {
      process.exit(0);
    }
    log(`未知消息类型：${String(type)}`);
  });
});

reader.on('close', () => {
  void pending.finally(() => process.exit(0));
});
