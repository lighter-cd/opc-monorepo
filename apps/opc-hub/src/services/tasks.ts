import type { Config } from '../config.js';
import { PUBLIC_CODES, PublicError } from '../errors.js';
import { isRecord } from '../protocol/guards.js';
import type {
  CancelTaskCommand,
  DownstreamMessage,
  GetTaskCommand,
  PermissionMode,
  RunTaskCommand,
  ScanCommand,
  TaskInteractionResponseCommand,
  TaskSnapshotMessage,
  TaskStatusMessage,
} from '../protocol/types.js';
import type { DeviceRecord, TaskEventRecord, TaskRecord, Store } from '../store/database.js';
import { nowIso } from '../store/database.js';
import { randomId } from '../util/ids.js';
import type { DeviceService } from './devices.js';
import type { Hub } from './hub.js';

const TERMINAL = new Set(['success', 'failed', 'cancelled', 'timeout']);

export interface DownstreamSender {
  send(deviceId: string, message: DownstreamMessage): boolean;
  isOnline(deviceId: string): boolean;
}

export interface DispatchInput {
  deviceId: string;
  agentType: string;
  cwd: string;
  prompt?: string;
  args?: string[];
  timeoutMs?: number;
  allowInteractive?: boolean;
  captureDiff?: boolean;
  sessionMode?: 'task' | 'conversation';
  permissionMode?: PermissionMode;
  requestedBy?: string;
  purpose?: string;
  serviceToken?: string;
  taskKind?: string;
  metadata?: Record<string, unknown>;
}

export interface InteractionResponseInput {
  taskId: string;
  requestId: string;
  state: 'accepted' | 'declined' | 'cancelled';
  payload?: Record<string, unknown>;
  /** 幂等键；缺省由 hub 生成。重试时应复用同一个值。 */
  responseId?: string;
  respondedBy?: string;
}

function isTerminal(status: string): boolean {
  return TERMINAL.has(status);
}

function compactObject<T extends Record<string, unknown>>(value: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(value).filter(([, item]) => item !== undefined),
  ) as Partial<T>;
}

export class TaskService {
  private sender: DownstreamSender | null = null;

  constructor(
    private readonly store: Store,
    private readonly devices: DeviceService,
    private readonly hub: Hub,
    private readonly config: Config,
  ) {}

  setSender(sender: DownstreamSender): void {
    this.sender = sender;
  }

  private requireSender(): DownstreamSender {
    if (!this.sender) throw new Error('TaskService 尚未绑定下行发送器');
    return this.sender;
  }

  get(taskId: string): TaskRecord | null {
    return this.store.getTask(taskId);
  }

  list(options: { deviceId?: string; status?: string; limit?: number; before?: string }): TaskRecord[] {
    return this.store.listTasks(options);
  }

  dispatch(input: DispatchInput): TaskRecord {
    const device = this.devices.get(input.deviceId);
    if (!device) throw new PublicError(404, PUBLIC_CODES.notFound, '设备不存在');
    if (!device.online) throw new PublicError(409, PUBLIC_CODES.deviceOffline, '设备当前不在线');
    if (!this.requireSender().isOnline(input.deviceId)) {
      throw new PublicError(409, PUBLIC_CODES.deviceOffline, 'WebSocket 尚未就绪');
    }
    this.assertAgent(device, input);

    const taskId = randomId('t_', 12);
    const now = nowIso();
    const task: TaskRecord = {
      taskId,
      deviceId: input.deviceId,
      agentType: input.agentType,
      cwd: input.cwd,
      prompt: input.prompt ?? null,
      args: input.args ?? [],
      status: 'running',
      phase: 'queued',
      queuePosition: null,
      exitCode: null,
      error: null,
      errorCode: null,
      stopReason: null,
      permissionMode: input.permissionMode ?? null,
      sessionMode: input.sessionMode ?? 'task',
      result: null,
      diff: null,
      changedFiles: [],
      diffTruncated: false,
      feedIncomplete: false,
      requestedBy: input.requestedBy ?? null,
      purpose: input.purpose ?? null,
      source: 'platform',
      createdAt: now,
      updatedAt: now,
      lastEventAt: now,
      lastEventSeq: null,
      pendingAck: true,
      lost: false,
      interactionId: null,
      taskKind: input.taskKind ?? 'task',
      metadata: input.metadata ?? {},
    };
    this.store.saveTask(task);

    const command: RunTaskCommand = {
      type: 'run_task',
      taskId,
      agentType: input.agentType,
      cwd: input.cwd,
      args: input.args ?? [],
      ...compactObject({
        prompt: input.prompt,
        timeoutMs: input.timeoutMs,
        allowInteractive: input.allowInteractive,
        captureDiff: input.captureDiff,
        sessionMode: input.sessionMode,
        permissionMode: input.permissionMode,
        requestedBy: input.requestedBy,
        purpose: input.purpose,
        serviceToken: input.serviceToken,
      }),
    };
    const sent = this.requireSender().send(task.deviceId, command);
    if (!sent) {
      task.status = 'failed';
      task.phase = null;
      task.error = '平台未能把任务写入设备连接';
      task.errorCode = 'device_offline';
      task.pendingAck = false;
      task.updatedAt = nowIso();
      this.store.saveTask(task);
      this.hub.publish('task', task);
      throw new PublicError(409, PUBLIC_CODES.deviceOffline, '设备连接不可写，任务未下发');
    }
    this.hub.publish('task', task);
    return task;
  }

  cancel(taskId: string): { task: TaskRecord; alreadySettled: boolean } {
    const task = this.store.getTask(taskId);
    if (!task) throw new PublicError(404, PUBLIC_CODES.notFound, '任务不存在');
    if (isTerminal(task.status)) return { task, alreadySettled: true };
    const device = this.devices.get(task.deviceId);
    if (!device?.online) throw new PublicError(409, PUBLIC_CODES.deviceOffline, '设备当前不在线');
    const command: CancelTaskCommand = { type: 'cancel_task', taskId };
    this.requireSender().send(task.deviceId, command);
    return { task, alreadySettled: false };
  }

  respondInteraction(input: InteractionResponseInput): { responseId: string } {
    const task = this.store.getTask(input.taskId);
    if (!task) throw new PublicError(404, PUBLIC_CODES.notFound, '任务不存在');
    if (isTerminal(task.status)) {
      throw new PublicError(409, PUBLIC_CODES.conflict, '任务已结束，不能再响应交互');
    }
    const interaction = this.store.getInteraction(input.taskId, input.requestId);
    if (!interaction) throw new PublicError(404, PUBLIC_CODES.notFound, '交互不存在');
    if (interaction.deviceId !== task.deviceId) {
      throw new PublicError(404, PUBLIC_CODES.notFound, '交互不属于该任务');
    }
    const terminalRequestStates = new Set(['resolved', 'failed', 'expired', 'cancelled']);
    if (interaction.requestState && terminalRequestStates.has(interaction.requestState)) {
      throw new PublicError(
        409,
        PUBLIC_CODES.conflict,
        interaction.errorCode
          ? `交互已结束：${interaction.errorCode}`
          : `交互已结束：${interaction.requestState}`,
      );
    }
    if (interaction.requestState === 'submitting') {
      throw new PublicError(409, PUBLIC_CODES.conflict, '交互正在提交，请等待 bridge 确认');
    }
    const device = this.devices.get(task.deviceId);
    if (!device?.online) throw new PublicError(409, PUBLIC_CODES.deviceOffline, '设备当前不在线');

    const payload = input.payload;
    if (input.state === 'accepted') {
      if (interaction.kind === 'permission') {
        const optionId = typeof payload?.['optionId'] === 'string' ? payload['optionId'].trim() : '';
        if (!optionId) {
          throw new PublicError(400, PUBLIC_CODES.invalidRequest, '选择权限时必须提供 optionId');
        }
      } else if (interaction.kind === 'form') {
        if (!isRecord(payload?.['content'])) {
          throw new PublicError(400, PUBLIC_CODES.invalidRequest, '提交表单时必须提供 content 对象');
        }
      }
    }

    const given = input.responseId?.trim();
    if (given && given.length > 128) {
      throw new PublicError(400, PUBLIC_CODES.invalidRequest, 'responseId 过长');
    }
    const responseId = given || randomId('rs_', 16);
    const respondedBy = input.respondedBy?.trim();
    if (respondedBy && respondedBy.length > 128) {
      throw new PublicError(400, PUBLIC_CODES.invalidRequest, 'respondedBy 过长');
    }
    const command: TaskInteractionResponseCommand = {
      type: 'task_interaction_response',
      taskId: input.taskId,
      requestId: input.requestId,
      responseId,
      state: input.state,
      ...(payload !== undefined ? { payload } : {}),
      ...(respondedBy ? { respondedBy } : {}),
    };
    const sent = this.requireSender().send(task.deviceId, command);
    if (!sent) throw new PublicError(409, PUBLIC_CODES.deviceOffline, '设备连接不可写，交互未下发');
    return { responseId };
  }

  scan(deviceId: string): string {
    const device = this.devices.get(deviceId);
    if (!device) throw new PublicError(404, PUBLIC_CODES.notFound, '设备不存在');
    if (!device.online) throw new PublicError(409, PUBLIC_CODES.deviceOffline, '设备当前不在线');
    const requestId = randomId('scan_', 8);
    const command: ScanCommand = { type: 'scan', requestId };
    this.requireSender().send(deviceId, command);
    return requestId;
  }

  ping(deviceId: string): void {
    const device = this.devices.get(deviceId);
    if (!device) throw new PublicError(404, PUBLIC_CODES.notFound, '设备不存在');
    if (!device.online) throw new PublicError(409, PUBLIC_CODES.deviceOffline, '设备当前不在线');
    this.requireSender().send(deviceId, { type: 'ping', at: Date.now() });
  }

  sync(deviceId: string, taskId: string, afterEventSeq?: number): string {
    const task = this.store.getTask(taskId);
    if (!task || task.deviceId !== deviceId) {
      throw new PublicError(404, PUBLIC_CODES.notFound, '任务不存在');
    }
    if (!this.devices.get(deviceId)?.online) {
      throw new PublicError(409, PUBLIC_CODES.deviceOffline, '设备当前不在线');
    }
    const requestId = randomId('req_', 8);
    const command: GetTaskCommand = {
      type: 'get_task',
      taskId,
      requestId,
      ...(afterEventSeq !== undefined
        ? { afterEventSeq }
        : task.lastEventSeq !== null
          ? { afterEventSeq: task.lastEventSeq }
          : {}),
    };
    this.requireSender().send(deviceId, command);
    return requestId;
  }

  /* ------------------------------ upstream handling ----------------------------- */

  acceptStatus(deviceId: string, message: TaskStatusMessage): void {
    const existing = this.store.getTask(message.taskId);
    if (existing && isTerminal(existing.status)) {
      if (!isTerminal(message.status)) {
        // 终态粘滞：迟到的 running 不得让任务回退。
        return;
      }
      if (existing.status !== message.status) {
        this.note(deviceId, message.taskId, `忽略重复/冲突终态：${message.status}（已记录 ${existing.status}）`);
        return;
      }
      // 同一终态的重复投递：只补齐缺的字段，不重复写状态事件。
      if (existing.result === null && message.result !== undefined) existing.result = message.result;
      if (existing.diff === null && message.diff !== undefined) existing.diff = message.diff;
      if (existing.changedFiles.length === 0 && message.changedFiles !== undefined) {
        existing.changedFiles = message.changedFiles;
      }
      existing.pendingAck = false;
      existing.updatedAt = nowIso();
      this.store.saveTask(existing);
      this.hub.publish('task', existing);
      return;
    }

    const now = nowIso();
    const task: TaskRecord = existing ?? this.placeholder(deviceId, message.taskId, now);
    const keepTerminal = isTerminal(task.status);

    if (!(keepTerminal && !isTerminal(message.status))) {
      task.status = message.status;
      task.phase = isTerminal(message.status)
        ? null
        : (message.phase ?? (message.status === 'running' ? 'running' : task.phase));
      task.queuePosition = message.queuePosition ?? null;
      task.interactionId = message.interactionId ?? null;
    }
    if (message.exitCode !== undefined) task.exitCode = message.exitCode;
    if (message.error !== undefined) task.error = message.error;
    if (message.errorCode !== undefined) task.errorCode = message.errorCode;
    if (message.stopReason !== undefined) task.stopReason = message.stopReason;
    if (message.permissionMode !== undefined) task.permissionMode = message.permissionMode;
    if (message.result !== undefined) task.result = message.result;
    if (message.diff !== undefined) task.diff = message.diff;
    if (message.changedFiles !== undefined) task.changedFiles = message.changedFiles;
    if (message.diffTruncated !== undefined) task.diffTruncated = message.diffTruncated;
    if (message.feedIncomplete !== undefined) task.feedIncomplete = message.feedIncomplete;
    if (message.requestedBy !== undefined) task.requestedBy = message.requestedBy;
    if (message.status === 'running') task.lost = false;
    task.pendingAck = false;
    task.updatedAt = now;
    task.lastEventAt = now;
    this.store.saveTask(task);
    this.appendEvent(task, 'task_status', message, now, message.eventSeq);
    this.store.saveTask(task);
    this.hub.publish('task', task);
  }

  /** 任意任务事件：落库、更新 lastEventSeq、实时广播。 */
  appendFor(deviceId: string, taskId: string, type: string, payload: Record<string, unknown>, at: string): void {
    const existing = this.store.getTask(taskId);
    const task = existing ?? this.placeholder(deviceId, taskId, nowIso());
    if (!existing) this.store.saveTask(task);
    const eventSeq = typeof payload['eventSeq'] === 'number' ? payload['eventSeq'] : null;
    this.appendEvent(task, type, payload, at, eventSeq ?? undefined);
    task.lastEventAt = nowIso();
    task.pendingAck = false;
    if (eventSeq !== null) {
      task.lastEventSeq = Math.max(task.lastEventSeq ?? 0, eventSeq);
    }
    this.store.saveTask(task);
    this.hub.publish('task', task);
  }

  handleSnapshot(deviceId: string, message: TaskSnapshotMessage): void {
    const task = this.store.getTask(message.taskId) ?? this.placeholder(deviceId, message.taskId, nowIso());
    const events = Array.isArray(message.events) ? message.events : [];
    for (const raw of events) {
      if (typeof raw !== 'object' || raw === null) continue;
      const event = raw as Record<string, unknown>;
      const eventSeq = typeof event['eventSeq'] === 'number' ? event['eventSeq'] : null;
      const type = typeof event['type'] === 'string' ? event['type'] : 'snapshot_event';
      const at =
        typeof event['at'] === 'string'
          ? event['at']
          : typeof event['createdAt'] === 'string'
            ? event['createdAt']
            : nowIso();
      const id = this.store.insertEvent({
        taskId: task.taskId,
        deviceId,
        eventSeq,
        type,
        at,
        payload: event,
      });
      if (id !== null) {
        this.hub.publish('task.event', {
          taskId: task.taskId,
          deviceId,
          event: {
            id,
            taskId: task.taskId,
            deviceId,
            eventSeq,
            type,
            at,
            payload: event,
          } satisfies TaskEventRecord,
        });
      }
      if (eventSeq !== null) {
        task.lastEventSeq = Math.max(task.lastEventSeq ?? 0, eventSeq);
      }
    }
    if (message.latestEventSeq !== undefined) {
      task.lastEventSeq = Math.max(task.lastEventSeq ?? 0, message.latestEventSeq);
    }
    const now = nowIso();
    task.lastEventAt = now;
    task.updatedAt = now;
    task.pendingAck = false;
    this.store.saveTask(task);
    if (!message.found) {
      this.note(deviceId, message.taskId, `平台补取历史失败：${message.errorCode ?? 'task_not_found'}`);
    }
    this.hub.publish('task', task);
    this.hub.publish('task.event', {
      taskId: task.taskId,
      deviceId,
      event: {
        id: this.store.lastEventId(task.taskId),
        taskId: task.taskId,
        deviceId,
        eventSeq: null,
        type: 'task_snapshot',
        at: now,
        payload: {
          found: message.found,
          mergedEvents: events.length,
          afterEventSeq: undefined,
          hasMoreBefore: message.hasMoreBefore ?? false,
          prunedThrough: message.prunedThrough,
        },
      } satisfies TaskEventRecord,
    });
    this.store.pruneEvents(task.taskId, this.config.maxEventsPerTask);
  }

  note(deviceId: string, taskId: string, text: string): void {
    const task = this.store.getTask(taskId) ?? this.placeholder(deviceId, taskId, nowIso());
    if (!this.store.getTask(taskId)) this.store.saveTask(task);
    const at = nowIso();
    const id = this.store.insertEvent({
      taskId,
      deviceId,
      eventSeq: null,
      type: 'platform_note',
      at,
      payload: { text },
    });
    if (id !== null) {
      this.hub.publish('task.event', {
        taskId,
        deviceId,
        event: {
          id,
          taskId,
          deviceId,
          eventSeq: null,
          type: 'platform_note',
          at,
          payload: { text },
        } satisfies TaskEventRecord,
      });
    }
    task.lastEventAt = at;
    task.updatedAt = at;
    this.store.saveTask(task);
    this.hub.publish('task', task);
  }

  noteDisconnect(deviceId: string, reason: string): void {
    for (const task of this.store.runningTasksForDevice(deviceId)) {
      this.note(deviceId, task.taskId, `设备连接断开（${reason}）；断线期间的日志不会重放，这里可能存在缺口。`);
    }
  }

  noteReconnect(deviceId: string): void {
    const running = this.store.runningTasksForDevice(deviceId);
    for (const task of running) {
      this.note(deviceId, task.taskId, '设备已重新连入，平台正在用 get_task 补取缺失事件。');
      try {
        this.sync(deviceId, task.taskId);
      } catch {
        // 设备刚连上时发送失败会由下一轮心跳/手动补取兜底。
      }
    }
  }

  watchdog(): number {
    const threshold = new Date(Date.now() - this.config.taskSilentLostMs).toISOString();
    let marked = 0;
    for (const task of this.store.tasksSilentSince(threshold)) {
      const device = this.devices.get(task.deviceId);
      if (device?.online && !device.stale) continue;
      task.lost = true;
      task.updatedAt = nowIso();
      this.store.saveTask(task);
      this.note(
        task.deviceId,
        task.taskId,
        `平台看门狗：设备离线且任务超过 ${Math.round(this.config.taskSilentLostMs / 60_000)} 分钟无事件，标记为失联。`,
      );
      this.hub.publish('task', task);
      marked += 1;
    }
    return marked;
  }

  /* --------------------------------- internals -------------------------------- */

  private appendEvent(
    task: TaskRecord,
    type: string,
    payload: unknown,
    at: string,
    eventSeq?: number,
  ): void {
    const id = this.store.insertEvent({
      taskId: task.taskId,
      deviceId: task.deviceId,
      eventSeq: eventSeq ?? null,
      type,
      at,
      payload,
    });
    if (id === null) return;
    if (eventSeq !== undefined) {
      task.lastEventSeq = Math.max(task.lastEventSeq ?? 0, eventSeq);
    }
    const event: TaskEventRecord = {
      id,
      taskId: task.taskId,
      deviceId: task.deviceId,
      eventSeq: eventSeq ?? null,
      type,
      at,
      payload,
    };
    this.hub.publish('task.event', { taskId: task.taskId, deviceId: task.deviceId, event });
    this.store.pruneEvents(task.taskId, this.config.maxEventsPerTask);
  }

  private placeholder(deviceId: string, taskId: string, at: string): TaskRecord {
    return {
      taskId,
      deviceId,
      agentType: '',
      cwd: '',
      prompt: null,
      args: [],
      status: 'running',
      phase: null,
      queuePosition: null,
      exitCode: null,
      error: null,
      errorCode: null,
      stopReason: null,
      permissionMode: null,
      sessionMode: null,
      result: null,
      diff: null,
      changedFiles: [],
      diffTruncated: false,
      feedIncomplete: false,
      requestedBy: null,
      purpose: null,
      source: 'remote',
      createdAt: at,
      updatedAt: at,
      lastEventAt: at,
      lastEventSeq: null,
      pendingAck: false,
      lost: false,
      interactionId: null,
      taskKind: 'task',
      metadata: {},
    };
  }

  private assertAgent(device: DeviceRecord, input: DispatchInput): void {
    const agent = this.devices.findAgent(device, input.agentType);
    if (device.agents.length > 0 && !agent) {
      throw new PublicError(400, 'tool_not_installed', `设备上没有 ${input.agentType}`);
    }
    if (agent?.status === 'not_installed') {
      throw new PublicError(400, 'tool_not_installed', `${input.agentType} 未安装`);
    }
    if (agent?.status === 'installed_no_cred') {
      throw new PublicError(400, 'tool_no_credentials', `${input.agentType} 缺少凭据`);
    }
    if (input.permissionMode === 'full') {
      if (!this.devices.hasCapability(device, 'permission-mode')) {
        throw new PublicError(
          400,
          PUBLIC_CODES.capabilityMissing,
          '该 bridge 未声明 permission-mode 能力，不能请求 full',
        );
      }
      const modes = agent?.executionModes;
      if (modes && modes.length > 0 && !modes.some((mode) => mode.permissionModes.includes('full'))) {
        throw new PublicError(
          400,
          'permission_mode_unsupported',
          `${input.agentType} 不支持 full 权限模式`,
        );
      }
    }
    if (input.sessionMode === 'conversation') {
      if (!this.devices.hasCapability(device, 'session-multi-turn')) {
        throw new PublicError(
          400,
          PUBLIC_CODES.capabilityMissing,
          '该 bridge 未声明 session-multi-turn 能力，不能开 conversation',
        );
      }
      const modes = agent?.executionModes;
      if (modes && modes.length > 0 && modes.every((mode) => mode.continuation === 'single-turn')) {
        throw new PublicError(
          400,
          PUBLIC_CODES.sessionNotContinuable,
          `${input.agentType} 是 single-turn，不能开 conversation`,
        );
      }
    }
    if (input.allowInteractive === true) {
      if (!this.devices.hasCapability(device, 'task-interaction')) {
        throw new PublicError(
          400,
          PUBLIC_CODES.capabilityMissing,
          '该 bridge 未声明 task-interaction 能力，不能开启交互',
        );
      }
      if (device.execution?.interactionEnabled !== true) {
        throw new PublicError(
          400,
          PUBLIC_CODES.capabilityMissing,
          '该 bridge 未开启 interaction_enabled，不能开启交互',
        );
      }
      if (input.permissionMode === 'full') {
        throw new PublicError(
          400,
          PUBLIC_CODES.invalidRequest,
          'full 权限模式与交互暂不兼容：请改用 default，或关闭交互',
        );
      }
      if (!input.prompt?.trim()) {
        throw new PublicError(
          400,
          PUBLIC_CODES.invalidRequest,
          '开启交互需要 prompt（bridge 会使用 ACP 通道）',
        );
      }
    }
  }
}
