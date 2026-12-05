import { PUBLIC_CODES, PublicError } from '../errors.js';
import type { PluginCommand, PluginResultMessage } from '../protocol/types.js';
import { nowIso, type MaintenanceRecord, type Store } from '../store/database.js';
import { randomId } from '../util/ids.js';
import type { DeviceService } from './devices.js';
import type { DownstreamSender } from './tasks.js';

export interface MaintenanceInput {
  method: string;
  params?: Record<string, unknown>;
  timeoutMs?: number;
  requestedBy?: string;
  purpose?: string;
  /** true 表示调用方已完成确认，危险操作直接执行；否则进入待审批。 */
  confirm?: boolean;
  approvedBy?: string;
}

const PLUGIN_ID = 'opc';
const PLUGIN_VERSION = 1;
const DEFAULT_TIMEOUT_MS = 300_000;
const MAX_TIMEOUT_MS = 1_800_000;
const COMMIT_PATTERN = /^[0-9a-f]{40}$/;

interface PendingMaintenance {
  recordId: string;
  deviceId: string;
  timer: NodeJS.Timeout;
}

function requiresApproval(method: string, params: Record<string, unknown>): boolean {
  if (method === 'capabilities.install' || method === 'capabilities.rollback') return true;
  if (method === 'projects.forget' && params['apply'] === true) return true;
  return false;
}

function optionalString(
  params: Record<string, unknown>,
  key: string,
  maxLength = 512,
): string | undefined {
  const value = params[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.length === 0 || value.length > maxLength) {
    throw new PublicError(400, PUBLIC_CODES.invalidRequest, `参数 ${key} 非法`);
  }
  return value;
}

function assertAbsolutePaths(params: Record<string, unknown>, key: string): void {
  const value = params[key];
  if (value === undefined) return;
  if (!Array.isArray(value) || value.length === 0) {
    throw new PublicError(400, PUBLIC_CODES.invalidRequest, `参数 ${key} 必须是非空数组`);
  }
  for (const item of value) {
    if (typeof item !== 'string' || item.length === 0 || item.includes('\0')) {
      throw new PublicError(400, PUBLIC_CODES.invalidRequest, `参数 ${key} 含非法路径`);
    }
    if (!item.startsWith('/')) {
      throw new PublicError(400, PUBLIC_CODES.invalidRequest, `参数 ${key} 必须是绝对路径`);
    }
  }
}

function validateParams(method: string, params: Record<string, unknown>): void {
  switch (method) {
    case 'capabilities.status': {
      const scope = optionalString(params, 'scope', 16) ?? 'auto';
      if (!['auto', 'global', 'project'].includes(scope)) {
        throw new PublicError(400, PUBLIC_CODES.invalidRequest, 'scope 非法');
      }
      optionalString(params, 'project');
      return;
    }
    case 'capabilities.install': {
      optionalString(params, 'ref', 128);
      const commit = optionalString(params, 'commit', 40);
      if (commit !== undefined && !COMMIT_PATTERN.test(commit)) {
        throw new PublicError(400, PUBLIC_CODES.invalidRequest, 'commit 必须是 40 位小写十六进制');
      }
      const scope = optionalString(params, 'scope', 16);
      if (scope !== undefined && !['auto', 'global', 'project'].includes(scope)) {
        throw new PublicError(400, PUBLIC_CODES.invalidRequest, 'scope 非法');
      }
      optionalString(params, 'project');
      optionalString(params, 'targets', 256);
      if (params['force'] !== undefined && typeof params['force'] !== 'boolean') {
        throw new PublicError(400, PUBLIC_CODES.invalidRequest, 'force 必须是布尔值');
      }
      return;
    }
    case 'capabilities.rollback': {
      optionalString(params, 'to', 128);
      const scope = optionalString(params, 'scope', 16);
      if (scope !== undefined && !['auto', 'global', 'project'].includes(scope)) {
        throw new PublicError(400, PUBLIC_CODES.invalidRequest, 'scope 非法');
      }
      optionalString(params, 'project');
      return;
    }
    case 'projects.scan': {
      assertAbsolutePaths(params, 'roots');
      if (
        params['maxProjects'] !== undefined &&
        (typeof params['maxProjects'] !== 'number' || !Number.isInteger(params['maxProjects']))
      ) {
        throw new PublicError(400, PUBLIC_CODES.invalidRequest, 'maxProjects 必须是整数');
      }
      return;
    }
    case 'projects.forget': {
      assertAbsolutePaths(params, 'paths');
      if (params['apply'] !== undefined && typeof params['apply'] !== 'boolean') {
        throw new PublicError(400, PUBLIC_CODES.invalidRequest, 'apply 必须是布尔值');
      }
      optionalString(params, 'backupDir');
      const sources = params['sources'];
      if (sources !== undefined) {
        if (!Array.isArray(sources) || sources.some((item) => typeof item !== 'string')) {
          throw new PublicError(400, PUBLIC_CODES.invalidRequest, 'sources 必须是字符串数组');
        }
      }
      return;
    }
    default:
      return;
  }
}

/**
 * opc_hub 侧维护入口：把维护操作作为 bridge `plugin` 下发，而不是伪装成 LLM run_task。
 * 请求先落库：危险操作先进入待审批，审批通过后才下发；结果异步回填。
 */
export class MaintenanceService {
  private sender: DownstreamSender | null = null;
  private readonly pending = new Map<string, PendingMaintenance>();

  constructor(
    private readonly store: Store,
    private readonly devices: DeviceService,
  ) {}

  setSender(sender: DownstreamSender): void {
    this.sender = sender;
  }

  list(deviceId: string, limit = 20): MaintenanceRecord[] {
    return this.store.listMaintenance({ deviceId, limit });
  }

  get(id: string): MaintenanceRecord | null {
    return this.store.getMaintenance(id);
  }

  start(deviceId: string, input: MaintenanceInput): MaintenanceRecord {
    const device = this.devices.get(deviceId);
    if (!device) throw new PublicError(404, PUBLIC_CODES.notFound, '设备不存在');
    if (!device.online) throw new PublicError(409, PUBLIC_CODES.deviceOffline, '设备当前不在线');
    if (!device.plugins.some((item) => item.id === PLUGIN_ID)) {
      throw new PublicError(409, PUBLIC_CODES.capabilityMissing, '设备未启用 opc 插件');
    }
    const plugin = device.plugins.find(
      (item) => item.id === PLUGIN_ID && item.version === PLUGIN_VERSION,
    );
    if (!plugin) {
      throw new PublicError(409, PUBLIC_CODES.capabilityMissing, '设备未声明 opc 维护扩展');
    }
    if (!plugin.methods.includes(input.method)) {
      throw new PublicError(400, 'method_not_supported', `设备未启用维护方法：${input.method}`);
    }
    if (!this.sender?.isOnline(deviceId)) {
      throw new PublicError(409, PUBLIC_CODES.deviceOffline, 'WebSocket 尚未就绪');
    }

    const params = input.params ?? {};
    validateParams(input.method, params);
    const needsApproval = requiresApproval(input.method, params);
    // confirm=true 表示调用方已完成确认；否则危险操作先落为待审批，不触碰设备。
    const approved = needsApproval && input.confirm === true;

    const now = nowIso();
    const record: MaintenanceRecord = {
      id: randomId('mreq_', 12),
      deviceId,
      plugin: PLUGIN_ID,
      pluginVersion: PLUGIN_VERSION,
      method: input.method,
      params,
      status: needsApproval && !approved ? 'awaiting_approval' : 'pending',
      result: null,
      errorCode: null,
      errorMessage: null,
      requestedBy: input.requestedBy ?? 'opc-hub',
      purpose: input.purpose ?? null,
      approvedBy: approved ? input.approvedBy ?? 'opc-hub-admin' : null,
      retryOf: null,
      createdAt: now,
      updatedAt: now,
    };
    this.store.saveMaintenance(record);
    if (record.status === 'awaiting_approval') return record;

    return this.dispatch(record, input.timeoutMs);
  }

  approve(id: string, approvedBy = 'opc-hub-admin', timeoutMs?: number): MaintenanceRecord {
    const record = this.store.getMaintenance(id);
    if (!record) throw new PublicError(404, PUBLIC_CODES.notFound, '维护请求不存在');
    if (record.status !== 'awaiting_approval') {
      throw new PublicError(409, 'not_awaiting_approval', '该维护请求不在待审批状态');
    }
    const device = this.devices.get(record.deviceId);
    if (!device?.online) {
      throw new PublicError(409, PUBLIC_CODES.deviceOffline, '设备当前不在线');
    }
    if (!this.sender?.isOnline(record.deviceId)) {
      throw new PublicError(409, PUBLIC_CODES.deviceOffline, 'WebSocket 尚未就绪');
    }
    record.status = 'pending';
    record.approvedBy = approvedBy;
    record.updatedAt = nowIso();
    this.store.saveMaintenance(record);
    return this.dispatch(record, timeoutMs);
  }

  reject(id: string, reason = '审批被拒绝'): MaintenanceRecord {
    const record = this.store.getMaintenance(id);
    if (!record) throw new PublicError(404, PUBLIC_CODES.notFound, '维护请求不存在');
    if (record.status !== 'awaiting_approval') {
      throw new PublicError(409, 'not_awaiting_approval', '该维护请求不在待审批状态');
    }
    record.status = 'cancelled';
    record.errorCode = 'approval_rejected';
    record.errorMessage = reason;
    record.updatedAt = nowIso();
    this.store.saveMaintenance(record);
    return record;
  }

  retry(id: string, approvedBy = 'opc-hub-admin'): MaintenanceRecord {
    const previous = this.store.getMaintenance(id);
    if (!previous) throw new PublicError(404, PUBLIC_CODES.notFound, '维护请求不存在');
    if (previous.status === 'pending') {
      throw new PublicError(409, 'maintenance_pending', '维护请求仍在执行，不能重试');
    }
    if (previous.status === 'awaiting_approval') return this.approve(previous.id, approvedBy);

    const record = this.start(previous.deviceId, {
      method: previous.method,
      params: previous.params,
      requestedBy: previous.requestedBy ?? approvedBy,
      ...(previous.purpose ? { purpose: previous.purpose } : {}),
      // 已审批过的请求沿用确认语义；被拒绝过的危险请求需要重新审批。
      confirm: previous.approvedBy !== null,
      approvedBy: previous.approvedBy ?? approvedBy,
    });
    record.retryOf = previous.id;
    this.store.saveMaintenance(record);
    return record;
  }

  handleResult(deviceId: string, message: PluginResultMessage): boolean {
    const entry = this.pending.get(message.requestId);
    if (!entry || entry.deviceId !== deviceId) return false;
    clearTimeout(entry.timer);
    this.pending.delete(message.requestId);
    const current = this.store.getMaintenance(message.requestId);
    if (!current || current.status !== 'pending') return false;
    this.devices.touch(deviceId);
    this.finish(
      current,
      message.ok
        ? { status: 'success', result: message.result }
        : {
            status: 'failed',
            errorCode: message.error?.code ?? 'maintenance_failed',
            errorMessage: message.error?.message ?? '维护请求失败',
          },
    );
    if (
      current.method === 'capabilities.install' ||
      current.method === 'capabilities.rollback'
    ) {
      this.updateCapability(deviceId, current, message);
    }
    return true;
  }

  cancelDevice(deviceId: string, reason: string): void {
    for (const [requestId, entry] of this.pending) {
      if (entry.deviceId !== deviceId) continue;
      clearTimeout(entry.timer);
      this.pending.delete(requestId);
      const current = this.store.getMaintenance(requestId);
      if (current && current.status === 'pending') {
        this.finish(current, {
          status: 'cancelled',
          errorCode: 'device_offline',
          errorMessage: reason,
        });
      }
    }
  }

  pendingCount(): number {
    return this.pending.size;
  }

  /** 把安装/回滚结果同步到设备能力状态，供设备详情页只读展示。 */
  private updateCapability(
    deviceId: string,
    request: MaintenanceRecord,
    message: PluginResultMessage,
  ): void {
    const previous = this.store.getDeviceCapability(deviceId);
    const result =
      message.result && typeof message.result === 'object' && !Array.isArray(message.result)
        ? (message.result as Record<string, unknown>)
        : {};
    const now = nowIso();
    const release = typeof result['release'] === 'string' ? result['release'] : previous?.release ?? null;
    const commit = typeof result['commit'] === 'string' ? result['commit'] : previous?.commit ?? null;
    const ref =
      typeof request.params['ref'] === 'string'
        ? request.params['ref']
        : previous?.ref ?? null;
    const targets = Array.isArray(result['targets'])
      ? result['targets'].filter((item): item is string => typeof item === 'string')
      : previous?.targets.assistants ?? [];
    this.store.saveDeviceCapability({
      deviceId,
      release,
      commit,
      ref,
      version: release,
      targets: { cli: result['cli'] === true || previous?.targets.cli === true, assistants: targets },
      status: message.ok ? 'installed' : 'failed',
      installedAt: message.ok
        ? typeof result['installedAt'] === 'string'
          ? result['installedAt']
          : now
        : previous?.installedAt ?? null,
      lastDeployTaskId: request.id,
      lastError: message.ok ? null : message.error?.message ?? '维护请求失败',
      updatedAt: now,
    });
  }

  private dispatch(record: MaintenanceRecord, requestedTimeoutMs?: number): MaintenanceRecord {
    const timeoutMs = Math.max(
      5_000,
      Math.min(requestedTimeoutMs ?? DEFAULT_TIMEOUT_MS, MAX_TIMEOUT_MS),
    );
    const command: PluginCommand = {
      type: 'plugin',
      plugin: PLUGIN_ID,
      pluginVersion: PLUGIN_VERSION,
      pluginMethod: record.method,
      requestId: record.id,
      params: record.params,
      timeoutMs,
      requestedBy: record.requestedBy ?? 'opc-hub',
      ...(record.purpose ? { purpose: record.purpose } : {}),
    };
    const sent = this.sender?.send(record.deviceId, command) ?? false;
    if (!sent) {
      this.finish(record, {
        status: 'failed',
        errorCode: 'device_offline',
        errorMessage: '维护请求未写入设备连接',
      });
      throw new PublicError(409, PUBLIC_CODES.deviceOffline, '维护请求未写入设备连接');
    }

    const timer = setTimeout(() => {
      this.pending.delete(record.id);
      const current = this.store.getMaintenance(record.id);
      if (!current || current.status !== 'pending') return;
      this.finish(current, {
        status: 'timeout',
        errorCode: 'maintenance_timeout',
        errorMessage: '维护请求超时',
      });
    }, timeoutMs);
    timer.unref();
    this.pending.set(record.id, { recordId: record.id, deviceId: record.deviceId, timer });
    return record;
  }

  private finish(
    record: MaintenanceRecord,
    update: {
      status: MaintenanceRecord['status'];
      result?: unknown;
      errorCode?: string;
      errorMessage?: string;
    },
  ): void {
    record.status = update.status;
    record.result = update.result ?? null;
    record.errorCode = update.errorCode ?? null;
    record.errorMessage = update.errorMessage ?? null;
    record.updatedAt = nowIso();
    this.store.saveMaintenance(record);
  }
}
