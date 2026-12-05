import {
  DEVICE_ID_PATTERN,
  PROTOCOL_VERSION,
  type AgentListItem,
  type ExecutionCapability,
  type HelloMessage,
  type UpstreamMessage,
} from './types.js';

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isDeviceId(value: unknown): value is string {
  return typeof value === 'string' && DEVICE_ID_PATTERN.test(value);
}

export function parseJsonObject(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

/**
 * 上行消息只要求 `type` 是字符串；字段校验交给具体处理器。
 * 平台必须容忍新版本新增的可选字段与未知消息类型。
 */
export function parseUpstream(value: unknown): UpstreamMessage | null {
  if (!isRecord(value)) return null;
  if (typeof value['type'] !== 'string' || value['type'].length === 0) return null;
  return value as UpstreamMessage;
}

export interface HelloValidation {
  ok: boolean;
  reason?: string;
  code?: 'protocol_incompatible' | 'invalid_device_id' | 'malformed_hello';
}

export function validateHello(value: unknown, expectedDeviceId: string | null): HelloValidation {
  if (!isRecord(value) || value['type'] !== 'hello') {
    return { ok: false, reason: '首帧不是 hello', code: 'malformed_hello' };
  }
  if (value['protocolVersion'] !== PROTOCOL_VERSION) {
    return {
      ok: false,
      reason: `protocolVersion=${String(value['protocolVersion'])}，本平台只支持 ${PROTOCOL_VERSION}`,
      code: 'protocol_incompatible',
    };
  }
  if (!isDeviceId(value['deviceId'])) {
    return { ok: false, reason: 'hello.deviceId 缺失或格式非法', code: 'invalid_device_id' };
  }
  if (expectedDeviceId && value['deviceId'] !== expectedDeviceId) {
    return { ok: false, reason: 'hello.deviceId 与 WS URL query 不一致', code: 'invalid_device_id' };
  }
  for (const key of ['cliVersion', 'platform', 'hostname'] as const) {
    if (typeof value[key] !== 'string' || value[key].length === 0) {
      return { ok: false, reason: `hello.${key} 缺失`, code: 'malformed_hello' };
    }
  }
  if (value['capabilities'] !== undefined && !isStringArray(value['capabilities'])) {
    return { ok: false, reason: 'hello.capabilities 必须是字符串数组', code: 'malformed_hello' };
  }
  if (value['plugins'] !== undefined && !isPlugins(value['plugins'])) {
    return { ok: false, reason: 'hello.plugins 必须是扩展数组', code: 'malformed_hello' };
  }
  return { ok: true };
}

export function asHello(value: Record<string, unknown>): HelloMessage {
  const capabilities = isStringArray(value['capabilities']) ? value['capabilities'] : undefined;
  return {
    type: 'hello',
    protocolVersion: PROTOCOL_VERSION,
    deviceId: String(value['deviceId']),
    cliVersion: String(value['cliVersion']),
    platform: String(value['platform']),
    hostname: String(value['hostname']),
    ...(capabilities ? { capabilities } : {}),
    ...(isPlugins(value['plugins']) ? { plugins: value['plugins'] } : {}),
    ...(isCapacity(value['capacity']) ? { capacity: value['capacity'] } : {}),
    ...(isExecution(value['execution']) ? { execution: value['execution'] } : {}),
  };
}

export function isPlugins(value: unknown): value is Array<{
  id: string;
  version: number;
  methods: string[];
}> {
  return (
    Array.isArray(value) &&
    value.every(
      (item) =>
        isRecord(item) &&
        typeof item['id'] === 'string' &&
        item['id'].length > 0 &&
        typeof item['version'] === 'number' &&
        Number.isInteger(item['version']) &&
        item['version'] > 0 &&
        isStringArray(item['methods']),
    )
  );
}

export function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

export function isCapacity(value: unknown): value is {
  maxTasks: number;
  maxQueued: number;
  running?: number;
  queued?: number;
} {
  if (!isRecord(value)) return false;
  return typeof value['maxTasks'] === 'number' && typeof value['maxQueued'] === 'number';
}

export function isExecution(value: unknown): value is ExecutionCapability {
  if (!isRecord(value)) return false;
  return (
    typeof value['permissionPolicy'] === 'string' &&
    typeof value['interactionEnabled'] === 'boolean'
  );
}

export function isAgentList(value: unknown): value is AgentListItem[] {
  return (
    Array.isArray(value) &&
    value.every(
      (item) =>
        isRecord(item) &&
        typeof item['kind'] === 'string' &&
        typeof item['display'] === 'string' &&
        typeof item['status'] === 'string' &&
        typeof item['capability'] === 'string',
    )
  );
}

export function str(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

export function num(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

export function bool(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined;
}
