import { PUBLIC_CODES, PublicError } from '../errors.js';
import { log } from '../logger.js';
import { isRecord } from '../protocol/guards.js';
import type { PluginCommand, PluginResultMessage } from '../protocol/types.js';
import { nowIso, type MaintenanceRecord, type Store } from '../store/database.js';
import { randomId } from '../util/ids.js';
import type { DeviceService } from './devices.js';
import type { Hub } from './hub.js';
import type { ProjectService } from './projects.js';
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
const AUTO_SCAN_INTERVAL_MS = 60_000;

interface PendingMaintenance {
  recordId: string;
  deviceId: string;
  timer: NodeJS.Timeout;
}

interface PendingInvocation {
  deviceId: string;
  resolve: (result: unknown) => void;
  reject: (error: Error) => void;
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
      optionalString(params, 'profile', 128);
      const capabilities = params['capabilities'];
      if (
        capabilities !== undefined &&
        (!Array.isArray(capabilities) || capabilities.some((item) => typeof item !== 'string'))
      ) {
        throw new PublicError(400, PUBLIC_CODES.invalidRequest, 'capabilities 必须是字符串数组');
      }
      const locale = optionalString(params, 'locale', 16);
      if (locale !== undefined && locale !== 'zh-cn' && locale !== 'en') {
        throw new PublicError(400, PUBLIC_CODES.invalidRequest, 'locale 必须是 zh-cn 或 en');
      }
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
    case 'projects.profile': {
      const project = optionalString(params, 'project');
      if (!project || (!project.startsWith('/') && !/^[A-Za-z]:[\\/]/.test(project))) {
        throw new PublicError(400, PUBLIC_CODES.invalidRequest, 'project 必须是绝对路径');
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
  private readonly invocations = new Map<string, PendingInvocation>();
  private readonly lastAutoScan = new Map<string, number>();

  constructor(
    private readonly store: Store,
    private readonly devices: DeviceService,
    private readonly projects: ProjectService,
    private readonly hub: Hub,
    private readonly autoScanEnabled = true,
  ) {}

  setSender(sender: DownstreamSender): void {
    this.sender = sender;
  }

  /**
   * hub 在设备 hello 成功后主动触发只读扫描。
   *
   * 不由插件主动上报：plugin 是 request/response，hub 需要持久化、去重、限流与错误处理。
   * 只调用 capabilities.status / projects.scan，不进入审批。
   */
  autoScanOnConnect(deviceId: string): void {
    if (!this.autoScanEnabled) return;
    const device = this.devices.get(deviceId);
    if (!device?.online) return;
    const plugin = device.plugins.find(
      (item) => item.id === PLUGIN_ID && item.version === PLUGIN_VERSION,
    );
    if (!plugin) return;
    const now = Date.now();
    if (now - (this.lastAutoScan.get(deviceId) ?? 0) < AUTO_SCAN_INTERVAL_MS) return;
    this.lastAutoScan.set(deviceId, now);

    const jobs: Array<{ method: string; params: Record<string, unknown> }> = [
      { method: 'capabilities.status', params: { scope: 'auto' } },
      { method: 'projects.scan', params: {} },
    ];
    for (const job of jobs) {
      if (!plugin.methods.includes(job.method)) continue;
      try {
        this.start(deviceId, {
          method: job.method,
          params: job.params,
          purpose: 'auto-connect',
          requestedBy: 'opc-hub',
        });
      } catch (error) {
        log('warn', `自动扫描 ${job.method} 未触发`, {
          deviceId,
          error: (error as Error).message,
        });
      }
    }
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

  /**
   * 只读插件调用：不落 maintenance 记录，直接等待 plugin_result。
   * 仅用于 projects.profile 这类 device:read 方法。
   */
  invokeReadOnly(
    deviceId: string,
    method: string,
    params: Record<string, unknown> = {},
    requestedTimeoutMs?: number,
  ): Promise<unknown> {
    const device = this.devices.get(deviceId);
    if (!device) throw new PublicError(404, PUBLIC_CODES.notFound, '设备不存在');
    if (!device.online) throw new PublicError(409, PUBLIC_CODES.deviceOffline, '设备当前不在线');
    const plugin = device.plugins.find(
      (item) => item.id === PLUGIN_ID && item.version === PLUGIN_VERSION,
    );
    if (!plugin) throw new PublicError(409, PUBLIC_CODES.capabilityMissing, '设备未声明 opc 维护扩展');
    if (!plugin.methods.includes(method)) {
      throw new PublicError(400, 'method_not_supported', `设备未启用维护方法：${method}`);
    }
    if (!this.sender?.isOnline(deviceId)) {
      throw new PublicError(409, PUBLIC_CODES.deviceOffline, 'WebSocket 尚未就绪');
    }
    validateParams(method, params);
    const timeoutMs = Math.max(
      5_000,
      Math.min(requestedTimeoutMs ?? DEFAULT_TIMEOUT_MS, MAX_TIMEOUT_MS),
    );
    const requestId = randomId('preq_', 8);
    const command: PluginCommand = {
      type: 'plugin',
      plugin: PLUGIN_ID,
      pluginVersion: PLUGIN_VERSION,
      pluginMethod: method,
      requestId,
      params,
      timeoutMs,
      requestedBy: 'opc-hub',
      purpose: 'read-only',
    };
    return new Promise<unknown>((resolvePromise, rejectPromise) => {
      const timer = setTimeout(() => {
        this.invocations.delete(requestId);
        rejectPromise(new PublicError(504, 'maintenance_timeout', '维护命令超时'));
      }, timeoutMs);
      timer.unref();
      this.invocations.set(requestId, {
        deviceId,
        resolve: resolvePromise,
        reject: rejectPromise,
        timer,
      });
      const sent = this.sender?.send(deviceId, command) ?? false;
      if (!sent) {
        clearTimeout(timer);
        this.invocations.delete(requestId);
        rejectPromise(new PublicError(409, PUBLIC_CODES.deviceOffline, '维护请求未写入设备连接'));
      }
    });
  }

  handleResult(deviceId: string, message: PluginResultMessage): boolean {
    const invocation = this.invocations.get(message.requestId);
    if (invocation) {
      if (invocation.deviceId !== deviceId) return false;
      clearTimeout(invocation.timer);
      this.invocations.delete(message.requestId);
      if (message.ok) invocation.resolve(message.result);
      else {
        invocation.reject(
          new PublicError(
            502,
            message.error?.code ?? 'maintenance_failed',
            message.error?.message ?? '维护命令失败',
          ),
        );
      }
      return true;
    }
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
    try {
      if (message.ok && current.method === 'projects.scan') {
        this.ingestProjectScan(deviceId, message.result);
      } else if (message.ok && current.method === 'capabilities.status') {
        this.updateCapabilityFromStatus(deviceId, message.result);
      }
    } catch (error) {
      // 结果已经落库；派生视图失败不能让 WS 消息处理崩掉。
      log('warn', '处理维护结果失败', {
        deviceId,
        method: current.method,
        error: (error as Error).message,
      });
    }
    if (
      current.method === 'capabilities.install' ||
      current.method === 'capabilities.rollback'
    ) {
      this.updateCapability(deviceId, current, message);
    }
    return true;
  }

  /**
   * projects.scan 结果落库：
   * - 全量候选写入 project_candidates；
   * - 路径存在的项目自动导入 projects；路径已不存在的旧记录只保留为候选；
   * - 通过 SSE 通知设备页 / 项目页刷新。
   */
  private ingestProjectScan(deviceId: string, result: unknown): void {
    if (!isRecord(result) || !Array.isArray(result['projects'])) {
      log('warn', '忽略字段非法的 projects.scan 结果', { deviceId });
      return;
    }
    const generatedAt =
      typeof result['generatedAt'] === 'string' ? result['generatedAt'] : nowIso();
    // 扫描结果代表设备当下的完整视图；全量重建候选，避免重复/过期行。
    this.store.deleteProjectCandidates(deviceId);
    const seen = new Set<string>();
    for (const raw of result['projects'].slice(0, 1000)) {
      if (!isRecord(raw)) continue;
      const path = raw['path'];
      if (
        typeof path !== 'string' ||
        path.length === 0 ||
        seen.has(path) ||
        (!path.startsWith('/') && !/^[A-Za-z]:[\\/]/.test(path))
      ) {
        continue;
      }
      seen.add(path);
      const name =
        typeof raw['name'] === 'string' && raw['name'].trim().length > 0
          ? raw['name'].trim().slice(0, 120)
          : path;
      const agents = Array.isArray(raw['agents'])
        ? raw['agents'].flatMap((item) => {
            if (!isRecord(item) || typeof item['kind'] !== 'string') return [];
            return [
              {
                kind: item['kind'],
                ...(typeof item['lastUsedAt'] === 'string'
                  ? { lastUsedAt: item['lastUsedAt'] }
                  : {}),
              },
            ];
          })
        : [];
      this.store.insertProjectCandidate({
        deviceId,
        taskId: null,
        path,
        name,
        agents,
        confidence: typeof raw['confidence'] === 'string' ? raw['confidence'] : null,
        exists: raw['exists'] === true,
        lastUsedAt: typeof raw['lastUsedAt'] === 'string' ? raw['lastUsedAt'] : null,
        createdAt: generatedAt,
      });
    }

    let candidates = this.store.listProjectCandidates(deviceId);
    // 已有项目对应的候选直接标记为已导入，避免重复出现在“待导入”里。
    const existingPaths = new Set(this.projects.list(deviceId).map((project) => project.cwd));
    if (existingPaths.size > 0) {
      this.store.markProjectCandidatesImported(
        deviceId,
        candidates
          .filter((candidate) => existingPaths.has(candidate.path))
          .map((candidate) => candidate.path),
      );
      candidates = this.store.listProjectCandidates(deviceId);
    }
    this.hub.publish('project.candidates', { deviceId, count: candidates.length });

    const autoPaths = candidates
      .filter((candidate) => candidate.exists)
      .map((candidate) => candidate.path);
    if (autoPaths.length === 0) return;
    try {
      const imported = this.projects.importCandidates(deviceId, autoPaths, 'auto-scan');
      if (imported.created.length > 0) {
        this.hub.publish('project.candidates', {
          deviceId,
          count: this.store.listProjectCandidates(deviceId).length,
          created: imported.created.length,
        });
      }
    } catch (error) {
      log('warn', '自动导入扫描项目失败', { deviceId, error: (error as Error).message });
    }
  }

  /** capabilities.status 结果同步到设备能力面板。 */
  private updateCapabilityFromStatus(deviceId: string, result: unknown): void {
    if (!isRecord(result)) {
      log('warn', '忽略字段非法的 capabilities.status 结果', { deviceId });
      return;
    }
    const previous = this.store.getDeviceCapability(deviceId);
    const installed = isRecord(result['installed']) ? result['installed'] : null;
    const problems = Array.isArray(result['problems'])
      ? result['problems'].filter((item): item is string => typeof item === 'string')
      : [];
    const now = nowIso();
    if (!installed) {
      this.store.saveDeviceCapability({
        deviceId,
        release: null,
        commit: null,
        ref: null,
        version: null,
        targets: {},
        status: 'missing',
        installedAt: null,
        lastDeployTaskId: previous?.lastDeployTaskId ?? null,
        lastError: problems.length > 0 ? problems.join('; ') : null,
        updatedAt: now,
      });
    } else {
      const targets = isRecord(installed['targets']) ? installed['targets'] : {};
      const assistants = isRecord(targets['assistants'])
        ? Object.keys(targets['assistants'])
        : [];
      const release = typeof installed['release'] === 'string' ? installed['release'] : null;
      const version =
        typeof installed['version'] === 'string' ? installed['version'] : release;
      this.store.saveDeviceCapability({
        deviceId,
        release,
        commit: typeof installed['commit'] === 'string' ? installed['commit'] : null,
        ref: typeof installed['ref'] === 'string' ? installed['ref'] : null,
        version,
        targets: { cli: targets['cli'] === true, assistants },
        status: result['ok'] === false ? 'outdated' : 'installed',
        installedAt:
          typeof installed['installedAt'] === 'string'
            ? installed['installedAt']
            : previous?.installedAt ?? null,
        lastDeployTaskId: previous?.lastDeployTaskId ?? null,
        lastError: problems.length > 0 ? problems.join('; ') : null,
        updatedAt: now,
      });
    }
    this.hub.publish('capability', {
      deviceId,
      capability: this.store.getDeviceCapability(deviceId),
    });
  }

  cancelDevice(deviceId: string, reason: string): void {
    for (const [requestId, entry] of this.invocations) {
      if (entry.deviceId !== deviceId) continue;
      clearTimeout(entry.timer);
      this.invocations.delete(requestId);
      entry.reject(new PublicError(409, PUBLIC_CODES.deviceOffline, reason));
    }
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
