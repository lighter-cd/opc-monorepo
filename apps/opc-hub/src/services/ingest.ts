import { log } from '../logger.js';
import { isAgentList, isRecord, num, str } from '../protocol/guards.js';
import type {
  Capacity,
  TaskStatus,
  TaskStatusMessage,
  UpstreamMessage,
} from '../protocol/types.js';
import { nowIso, type Store } from '../store/database.js';
import type { DeviceService } from './devices.js';
import type { Hub } from './hub.js';
import type { TaskService } from './tasks.js';

const TASK_STATUSES = new Set<TaskStatus>(['running', 'success', 'failed', 'cancelled', 'timeout']);

export class IngestService {
  private readonly unknownTypes = new Set<string>();

  constructor(
    private readonly store: Store,
    private readonly devices: DeviceService,
    private readonly tasks: TaskService,
    private readonly hub: Hub,
  ) {}

  handle(deviceId: string, message: UpstreamMessage): void {
    const type = message.type;
    const raw = message as unknown as Record<string, unknown>;
    this.devices.touch(deviceId);

    switch (type) {
      case 'agent_list': {
        const agents = raw['agents'];
        const scannedAt = str(raw['scannedAt']) ?? nowIso();
        if (isAgentList(agents)) this.devices.updateAgents(deviceId, agents, scannedAt);
        else log('warn', '忽略字段非法的 agent_list', { deviceId });
        return;
      }
      case 'scan_progress': {
        const items = raw['items'];
        const scannedAt = str(raw['scannedAt']) ?? nowIso();
        if (isAgentList(items)) this.devices.mergeScanProgress(deviceId, items, scannedAt);
        return;
      }
      case 'scan_result': {
        const agents = raw['agents'];
        const scannedAt = str(raw['scannedAt']) ?? nowIso();
        if (isAgentList(agents)) this.devices.updateAgents(deviceId, agents, scannedAt);
        return;
      }
      case 'capacity_update': {
        const capacity: Capacity = {
          running: num(raw['running']) ?? 0,
          queued: num(raw['queued']) ?? 0,
          maxTasks: num(raw['maxTasks']) ?? 0,
          maxQueued: num(raw['maxQueued']) ?? 0,
        };
        this.devices.updateCapacity(deviceId, capacity);
        return;
      }
      case 'task_status': {
        const taskId = str(raw['taskId']);
        const status = str(raw['status']) as TaskStatus | undefined;
        if (!taskId || !status || !TASK_STATUSES.has(status)) {
          log('warn', '忽略字段非法的 task_status', { deviceId, taskId, status });
          return;
        }
        const normalized = this.normalizeStatus(raw, taskId, status);
        this.tasks.acceptStatus(deviceId, normalized);
        return;
      }
      case 'task_log': {
        const taskId = str(raw['taskId']);
        const data = str(raw['data']);
        if (!taskId || data === undefined) return;
        this.tasks.appendFor(deviceId, taskId, 'task_log', raw, nowIso());
        return;
      }
      case 'task_step': {
        const taskId = str(raw['taskId']);
        if (!taskId) return;
        this.tasks.appendFor(deviceId, taskId, 'task_step', raw, str(raw['at']) ?? nowIso());
        return;
      }
      case 'task_message': {
        const taskId = str(raw['taskId']);
        if (!taskId) return;
        this.tasks.appendFor(deviceId, taskId, 'task_message', raw, str(raw['at']) ?? nowIso());
        return;
      }
      case 'task_artifact': {
        const taskId = str(raw['taskId']);
        if (!taskId) return;
        this.tasks.appendFor(deviceId, taskId, 'task_artifact', raw, nowIso());
        return;
      }
      case 'task_snapshot': {
        const taskId = str(raw['taskId']);
        if (!taskId) return;
        this.tasks.handleSnapshot(deviceId, {
          type: 'task_snapshot',
          taskId,
          found: raw['found'] === true,
          ...(str(raw['requestId']) ? { requestId: str(raw['requestId']) } : {}),
          ...(Array.isArray(raw['events'])
            ? { events: raw['events'] as Array<Record<string, unknown>> }
            : {}),
          ...(num(raw['latestEventSeq']) !== undefined
            ? { latestEventSeq: num(raw['latestEventSeq']) }
            : {}),
          ...(num(raw['oldestEventSeq']) !== undefined
            ? { oldestEventSeq: num(raw['oldestEventSeq']) }
            : {}),
          ...(typeof raw['hasMoreBefore'] === 'boolean'
            ? { hasMoreBefore: raw['hasMoreBefore'] }
            : {}),
          ...(str(raw['errorCode']) ? { errorCode: str(raw['errorCode']) } : {}),
        });
        return;
      }
      case 'task_interaction_request': {
        const taskId = str(raw['taskId']);
        const requestId = str(raw['requestId']);
        if (!taskId || !requestId) return;
        const at = nowIso();
        this.store.saveInteraction({
          requestId,
          taskId,
          deviceId,
          kind: str(raw['kind']) ?? 'unknown',
          state: 'pending',
          requestState: 'pending',
          responseStatus: null,
          errorCode: null,
          resultSeq: null,
          turnId: str(raw['turnId']) ?? null,
          expiresAt: str(raw['expiresAt']) ?? null,
          payload: isRecord(raw['payload']) ? raw['payload'] : {},
          responseId: null,
          result: null,
          createdAt: at,
          updatedAt: at,
        });
        this.tasks.appendFor(deviceId, taskId, 'task_interaction_request', raw, at);
        this.hub.publish('interaction', {
          taskId,
          requestId,
          deviceId,
          state: 'pending',
          requestState: 'pending',
        });
        return;
      }
      case 'task_interaction_result': {
        const taskId = str(raw['taskId']);
        const requestId = str(raw['requestId']);
        if (!taskId || !requestId) return;
        const at = str(raw['at']) ?? nowIso();
        const previous = this.store
          .listInteractions(taskId)
          .find((item) => item.requestId === requestId);
        const state = str(raw['state']) ?? 'failed';
        const requestState =
          str(raw['requestState']) ??
          (state === 'accepted' || state === 'declined'
            ? 'resolved'
            : state === 'cancelled' || state === 'expired' || state === 'failed'
              ? state
              : previous?.requestState ?? 'failed');
        const resultSeq = num(raw['resultSeq']) ?? previous?.resultSeq ?? null;
        if (
          previous?.resultSeq !== null &&
          previous?.resultSeq !== undefined &&
          resultSeq !== null &&
          resultSeq < previous.resultSeq
        ) {
          return;
        }
        this.store.saveInteraction({
          requestId,
          taskId,
          deviceId,
          kind: previous?.kind ?? 'unknown',
          state,
          requestState,
          responseStatus: str(raw['responseStatus']) ?? null,
          errorCode: str(raw['errorCode']) ?? null,
          resultSeq,
          turnId: previous?.turnId ?? null,
          expiresAt: previous?.expiresAt ?? null,
          payload: previous?.payload ?? {},
          responseId: str(raw['responseId']) ?? null,
          result: isRecord(raw['resolution'])
            ? raw['resolution']
            : isRecord(raw['resultPayload'])
              ? raw['resultPayload']
              : null,
          createdAt: previous?.createdAt ?? at,
          updatedAt: at,
        });
        this.tasks.appendFor(deviceId, taskId, 'task_interaction_result', raw, at);
        this.hub.publish('interaction', {
          taskId,
          requestId,
          deviceId,
          state,
          requestState,
        });
        return;
      }
      case 'message_ack':
      case 'session_ack': {
        const taskId = str(raw['taskId']);
        if (!taskId) return;
        this.tasks.appendFor(deviceId, taskId, type, raw, str(raw['at']) ?? nowIso());
        return;
      }
      case 'artifact_upload_ready':
      case 'artifact_upload_chunk_ack':
      case 'artifact_upload_result':
      case 'artifact_download_ready':
      case 'artifact_download_chunk':
      case 'artifact_download_result':
      case 'artifact_transfer_status':
      case 'artifact_content': {
        const taskId = str(raw['taskId']);
        if (taskId) this.tasks.appendFor(deviceId, taskId, type, raw, nowIso());
        return;
      }
      case 'interaction_url': {
        const taskId = str(raw['taskId']);
        if (taskId) this.tasks.appendFor(deviceId, taskId, 'interaction_url', raw, nowIso());
        return;
      }
      case 'pong': {
        return;
      }
      default: {
        if (!this.unknownTypes.has(type)) {
          this.unknownTypes.add(type);
          log('warn', '收到未识别的上行消息类型（已忽略，不影响连接）', { deviceId, type });
        }
      }
    }
  }

  private normalizeStatus(
    message: Record<string, unknown>,
    taskId: string,
    status: TaskStatus,
  ): TaskStatusMessage {
    return {
      type: 'task_status',
      taskId,
      status,
      ...(num(message['exitCode']) !== undefined ? { exitCode: num(message['exitCode']) } : {}),
      ...(str(message['error']) !== undefined ? { error: str(message['error']) } : {}),
      ...(str(message['errorCode']) !== undefined ? { errorCode: str(message['errorCode']) } : {}),
      ...(str(message['phase']) !== undefined
        ? { phase: str(message['phase']) as TaskStatusMessage['phase'] }
        : {}),
      ...(num(message['queuePosition']) !== undefined
        ? { queuePosition: num(message['queuePosition']) }
        : {}),
      ...(str(message['turnId']) !== undefined ? { turnId: str(message['turnId']) } : {}),
      ...(num(message['eventSeq']) !== undefined ? { eventSeq: num(message['eventSeq']) } : {}),
      ...(str(message['permissionMode']) !== undefined
        ? { permissionMode: str(message['permissionMode']) as TaskStatusMessage['permissionMode'] }
        : {}),
      ...(str(message['interactionId']) !== undefined
        ? { interactionId: str(message['interactionId']) }
        : {}),
      ...(str(message['stopReason']) !== undefined
        ? { stopReason: str(message['stopReason']) as TaskStatusMessage['stopReason'] }
        : {}),
      ...(typeof message['feedIncomplete'] === 'boolean'
        ? { feedIncomplete: message['feedIncomplete'] }
        : {}),
      ...(str(message['diff']) !== undefined ? { diff: str(message['diff']) } : {}),
      ...(Array.isArray(message['changedFiles'])
        ? {
            changedFiles: message['changedFiles'].filter(
              (item): item is string => typeof item === 'string',
            ),
          }
        : {}),
      ...(typeof message['diffTruncated'] === 'boolean'
        ? { diffTruncated: message['diffTruncated'] }
        : {}),
      ...(str(message['result']) !== undefined ? { result: str(message['result']) } : {}),
      ...(str(message['requestedBy']) !== undefined
        ? { requestedBy: str(message['requestedBy']) }
        : {}),
    };
  }
}
