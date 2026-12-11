import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Config } from '../../config.js';
import { PUBLIC_CODES, PublicError } from '../../errors.js';
import { bool, isRecord, num, str } from '../../protocol/guards.js';
import type { PermissionMode } from '../../protocol/types.js';
import type { Store } from '../../store/database.js';
import type { CapabilityService } from '../../services/capabilities.js';
import type { DeviceService } from '../../services/devices.js';
import type { Hub } from '../../services/hub.js';
import type { MaintenanceService } from '../../services/maintenance.js';
import type { ProjectService } from '../../services/projects.js';
import { parseProjectUpdate } from '../../services/projects.js';
import type { TaskService } from '../../services/tasks.js';
import type { WsGateway } from '../../ws/gateway.js';
import { buildOverview } from '../../services/overview.js';
import { escapeHtml, readJson, sendJson, sendText } from '../respond.js';

export interface DashboardDeps {
  config: Config;
  store: Store;
  devices: DeviceService;
  tasks: TaskService;
  hub: Hub;
  gateway: WsGateway;
  startedAt: number;
  capabilities: CapabilityService;
  projects: ProjectService;
  maintenance: MaintenanceService;
}

function overviewOf(deps: DashboardDeps) {
  return buildOverview({
    store: deps.store,
    devices: deps.devices,
    config: deps.config,
    wsConnections: deps.gateway.onlineCount(),
    startedAt: deps.startedAt,
  });
}

function requireString(body: Record<string, unknown>, key: string, max = 4000): string {
  const value = body[key];
  if (typeof value !== 'string' || value.length === 0) {
    throw new PublicError(400, PUBLIC_CODES.invalidRequest, `${key} 缺失`);
  }
  if (value.length > max) {
    throw new PublicError(400, PUBLIC_CODES.invalidRequest, `${key} 过长`);
  }
  return value;
}

function optionalString(body: Record<string, unknown>, key: string, max = 200): string | undefined {
  const value = body[key];
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string') {
    throw new PublicError(400, PUBLIC_CODES.invalidRequest, `${key} 必须是字符串`);
  }
  if (value.length > max) {
    throw new PublicError(400, PUBLIC_CODES.invalidRequest, `${key} 过长`);
  }
  return value;
}

function optionalStringArray(body: Record<string, unknown>, key: string): string[] | undefined {
  const value = body[key];
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) {
    throw new PublicError(400, PUBLIC_CODES.invalidRequest, `${key} 必须是字符串数组`);
  }
  return value as string[];
}

function parsePermissionMode(value: unknown): PermissionMode | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (value !== 'default' && value !== 'full') {
    throw new PublicError(400, PUBLIC_CODES.invalidRequest, 'permissionMode 只能是 default/full');
  }
  return value;
}

export async function handleDashboardRoute(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  deps: DashboardDeps,
): Promise<boolean> {
  const path = url.pathname;
  const method = req.method ?? 'GET';

  if (path === '/api/health' && method === 'GET') {
    const overview = overviewOf(deps);
    sendJson(res, 200, {
      status: 'ok',
      ready: true,
      version: deps.config.version,
      uptimeSec: overview.uptimeSec,
      devicesOnline: overview.devices.online,
      devicesTotal: overview.devices.total,
      wsConnections: overview.wsConnections,
    });
    return true;
  }

  if (path === '/api/overview' && method === 'GET') {
    sendJson(res, 200, overviewOf(deps));
    return true;
  }

  if (path === '/api/devices' && method === 'GET') {
    sendJson(res, 200, { devices: deps.devices.list() });
    return true;
  }

  if (path === '/api/config' && method === 'GET') {
    sendJson(res, 200, {
      capability: {
        repoUrl: deps.config.capabilityRepoUrl,
        ref: deps.config.capabilityRef,
        commit: deps.config.capabilityCommit,
        configured: Boolean(deps.config.capabilityRepoUrl && deps.config.capabilityCommit),
      },
    });
    return true;
  }

  if (path === '/api/projects' && method === 'GET') {
    sendJson(res, 200, {
      projects: deps.projects.list(url.searchParams.get('deviceId') ?? undefined),
    });
    return true;
  }

  if (path === '/api/projects' && method === 'POST') {
    const body = await readJson(req);
    if (!isRecord(body)) throw new PublicError(400, PUBLIC_CODES.invalidRequest, '请求体必须是对象');
    const project = deps.projects.create({
      deviceId: requireString(body, 'deviceId', 128),
      cwd: requireString(body, 'cwd', 2000),
      ...(optionalString(body, 'name', 120) ? { name: optionalString(body, 'name', 120) as string } : {}),
      ...(optionalString(body, 'defaultAgent', 128)
        ? { defaultAgent: optionalString(body, 'defaultAgent', 128) as string }
        : {}),
      ...(optionalString(body, 'description', 500)
        ? { description: optionalString(body, 'description', 500) as string }
        : {}),
      ...(optionalString(body, 'source', 40) ? { source: optionalString(body, 'source', 40) as string } : {}),
    });
    sendJson(res, 201, project);
    return true;
  }

  if (path === '/api/projects/import' && method === 'POST') {
    const body = await readJson(req);
    if (!isRecord(body)) throw new PublicError(400, PUBLIC_CODES.invalidRequest, '请求体必须是对象');
    const paths = optionalStringArray(body, 'paths');
    if (!paths || paths.length === 0) {
      throw new PublicError(400, PUBLIC_CODES.invalidRequest, 'paths 不能为空');
    }
    sendJson(res, 200, deps.projects.importCandidates(requireString(body, 'deviceId', 128), paths));
    return true;
  }

  const projectDetailMatch = /^\/api\/projects\/([^/]+)\/detail$/.exec(path);
  if (projectDetailMatch && projectDetailMatch[1] && method === 'GET') {
    sendJson(res, 200, deps.projects.detail(projectDetailMatch[1]));
    return true;
  }

  const projectProfileMatch = /^\/api\/projects\/([^/]+)\/profile$/.exec(path);
  if (projectProfileMatch && projectProfileMatch[1] && method === 'GET') {
    const project = deps.projects.get(projectProfileMatch[1]);
    const profile = await deps.maintenance.invokeReadOnly(project.deviceId, 'projects.profile', {
      project: project.cwd,
    });
    sendJson(res, 200, { project, profile });
    return true;
  }

  const projectCapabilitiesMatch = /^\/api\/projects\/([^/]+)\/capabilities$/.exec(path);
  if (projectCapabilitiesMatch && projectCapabilitiesMatch[1] && method === 'GET') {
    const project = deps.projects.get(projectCapabilitiesMatch[1]);
    const status = await deps.maintenance.invokeReadOnly(project.deviceId, 'capabilities.status', {
      scope: 'project',
      project: project.cwd,
    });
    sendJson(res, 200, { project, status });
    return true;
  }

  const projectInstallMatch = /^\/api\/projects\/([^/]+)\/capabilities\/install$/.exec(path);
  if (projectInstallMatch && projectInstallMatch[1] && method === 'POST') {
    const project = deps.projects.get(projectInstallMatch[1]);
    const body = await readJson(req);
    if (!isRecord(body)) throw new PublicError(400, PUBLIC_CODES.invalidRequest, '请求体必须是对象');
    const ref = optionalString(body, 'ref', 128) ?? deps.config.capabilityRef;
    const commit = optionalString(body, 'commit', 40) ?? deps.config.capabilityCommit;
    if (!ref || !commit) {
      throw new PublicError(
        400,
        PUBLIC_CODES.invalidRequest,
        '缺少能力包 ref/commit：请配置 CAPABILITY_REF / CAPABILITY_COMMIT，或在请求中提供',
      );
    }
    if (!/^[0-9a-f]{40}$/.test(commit)) {
      throw new PublicError(400, PUBLIC_CODES.invalidRequest, 'commit 必须是 40 位小写十六进制');
    }
    const profile = optionalString(body, 'profile', 128);
    const locale = optionalString(body, 'locale', 16);
    if (locale !== undefined && locale !== 'zh-cn' && locale !== 'en') {
      throw new PublicError(400, PUBLIC_CODES.invalidRequest, 'locale 必须是 zh-cn 或 en');
    }
    const capabilities = optionalStringArray(body, 'capabilities');
    const targets = optionalString(body, 'targets', 256) ?? 'auto';
    const request = deps.maintenance.start(project.deviceId, {
      method: 'capabilities.install',
      params: {
        ref,
        commit,
        scope: 'project',
        project: project.cwd,
        targets,
        ...(profile ? { profile } : {}),
        ...(capabilities && capabilities.length > 0 ? { capabilities } : {}),
        ...(locale ? { locale } : {}),
      },
      purpose: 'project-capabilities',
      requestedBy: 'opc-hub',
    });
    sendJson(res, 202, { request });
    return true;
  }

  const projectMatch = /^\/api\/projects\/([^/]+)$/.exec(path);
  if (projectMatch && projectMatch[1] && method === 'GET') {
    sendJson(res, 200, deps.projects.get(projectMatch[1]));
    return true;
  }
  if (projectMatch && projectMatch[1] && method === 'PATCH') {
    const body = await readJson(req);
    if (!isRecord(body)) throw new PublicError(400, PUBLIC_CODES.invalidRequest, '请求体必须是对象');
    sendJson(res, 200, deps.projects.update(projectMatch[1], parseProjectUpdate(body)));
    return true;
  }
  if (projectMatch && projectMatch[1] && method === 'DELETE') {
    deps.projects.delete(projectMatch[1]);
    sendJson(res, 200, { ok: true });
    return true;
  }

  const deviceMatch = /^\/api\/devices\/([^/]+)$/.exec(path);
  if (deviceMatch && deviceMatch[1] && method === 'GET') {
    const device = deps.devices.get(deviceMatch[1]);
    if (!device) throw new PublicError(404, PUBLIC_CODES.notFound, '设备不存在');
    sendJson(res, 200, {
      device,
      connections: deps.store.listConnections(device.deviceId, 20),
      capacitySamples: deps.store.capacitySamples(device.deviceId, 60),
      tasks: deps.store.listTasks({ deviceId: device.deviceId, limit: 30 }),
      capability: deps.capabilities.status(device.deviceId),
      projectCandidates: deps.capabilities.candidates(device.deviceId),
      projects: deps.projects.list(device.deviceId),
      maintenance: deps.maintenance.list(device.deviceId, 20),
    });
    return true;
  }

  const capabilityMatch = /^\/api\/devices\/([^/]+)\/capabilities$/.exec(path);
  if (capabilityMatch && capabilityMatch[1] && method === 'GET') {
    sendJson(res, 200, { capability: deps.capabilities.status(capabilityMatch[1]) });
    return true;
  }

  const maintenanceMatch = /^\/api\/devices\/([^/]+)\/maintenance$/.exec(path);
  if (maintenanceMatch && maintenanceMatch[1] && method === 'GET') {
    const requestedLimit = Number(url.searchParams.get('limit') ?? '20');
    const limit = Math.max(
      1,
      Math.min(Number.isFinite(requestedLimit) ? Math.trunc(requestedLimit) : 20, 100),
    );
    sendJson(res, 200, { requests: deps.maintenance.list(maintenanceMatch[1], limit) });
    return true;
  }
  if (maintenanceMatch && maintenanceMatch[1] && method === 'POST') {
    const body = await readJson(req);
    if (!isRecord(body)) throw new PublicError(400, PUBLIC_CODES.invalidRequest, '请求体必须是对象');
    const params = body['params'];
    if (params !== undefined && !isRecord(params)) {
      throw new PublicError(400, PUBLIC_CODES.invalidRequest, 'params 必须是对象');
    }
    const request = deps.maintenance.start(maintenanceMatch[1], {
      method: requireString(body, 'method', 128),
      ...(params ? { params } : {}),
      ...(num(body['timeoutMs']) !== undefined ? { timeoutMs: num(body['timeoutMs']) as number } : {}),
      requestedBy: 'opc-hub',
      purpose: optionalString(body, 'purpose', 64),
      confirm: body['confirm'] === true,
      approvedBy: 'opc-hub-admin',
    });
    sendJson(res, 202, { request });
    return true;
  }

  const maintenanceApproveMatch = /^\/api\/maintenance\/([^/]+)\/approve$/.exec(path);
  if (maintenanceApproveMatch && maintenanceApproveMatch[1] && method === 'POST') {
    const body = await readJson(req);
    const timeoutMs = isRecord(body) && num(body['timeoutMs']) !== undefined
      ? (num(body['timeoutMs']) as number)
      : undefined;
    const request = deps.maintenance.approve(
      maintenanceApproveMatch[1],
      'opc-hub-admin',
      timeoutMs,
    );
    sendJson(res, 202, { request });
    return true;
  }

  const maintenanceRejectMatch = /^\/api\/maintenance\/([^/]+)\/reject$/.exec(path);
  if (maintenanceRejectMatch && maintenanceRejectMatch[1] && method === 'POST') {
    const body = await readJson(req);
    const reason =
      (isRecord(body) ? optionalString(body, 'reason', 512) : undefined) ?? '审批被拒绝';
    sendJson(res, 200, { request: deps.maintenance.reject(maintenanceRejectMatch[1], reason) });
    return true;
  }

  const maintenanceRetryMatch = /^\/api\/maintenance\/([^/]+)\/retry$/.exec(path);
  if (maintenanceRetryMatch && maintenanceRetryMatch[1] && method === 'POST') {
    const request = deps.maintenance.retry(maintenanceRetryMatch[1], 'opc-hub-admin');
    sendJson(res, 202, { request });
    return true;
  }

  const maintenanceGetMatch = /^\/api\/maintenance\/([^/]+)$/.exec(path);
  if (maintenanceGetMatch && maintenanceGetMatch[1] && method === 'GET') {
    const request = deps.maintenance.get(maintenanceGetMatch[1]);
    if (!request) throw new PublicError(404, PUBLIC_CODES.notFound, '维护请求不存在');
    sendJson(res, 200, { request });
    return true;
  }

  const candidatesMatch = /^\/api\/devices\/([^/]+)\/project-candidates$/.exec(path);
  if (candidatesMatch && candidatesMatch[1] && method === 'GET') {
    sendJson(res, 200, {
      candidates: deps.capabilities.candidates(candidatesMatch[1]),
    });
    return true;
  }
  if (candidatesMatch && candidatesMatch[1] && method === 'DELETE') {
    deps.store.clearProjectCandidates(candidatesMatch[1]);
    sendJson(res, 200, { ok: true });
    return true;
  }

  const deviceScanMatch = /^\/api\/devices\/([^/]+)\/scan$/.exec(path);
  if (deviceScanMatch && deviceScanMatch[1] && method === 'POST') {
    const requestId = deps.tasks.scan(deviceScanMatch[1]);
    sendJson(res, 202, { ok: true, requestId });
    return true;
  }

  const devicePingMatch = /^\/api\/devices\/([^/]+)\/ping$/.exec(path);
  if (devicePingMatch && devicePingMatch[1] && method === 'POST') {
    deps.tasks.ping(devicePingMatch[1]);
    sendJson(res, 202, { ok: true });
    return true;
  }

  if (path === '/api/tasks' && method === 'GET') {
    const tasks = deps.store.listTasks({
      ...(url.searchParams.get('deviceId')
        ? { deviceId: url.searchParams.get('deviceId') as string }
        : {}),
      ...(url.searchParams.get('status') ? { status: url.searchParams.get('status') as string } : {}),
      limit: Number(url.searchParams.get('limit') ?? 50),
      ...(url.searchParams.get('before') ? { before: url.searchParams.get('before') as string } : {}),
    });
    const nextCursor = tasks.length > 0 ? tasks[tasks.length - 1]?.updatedAt ?? null : null;
    sendJson(res, 200, { tasks, nextCursor });
    return true;
  }

  if (path === '/api/tasks' && method === 'POST') {
    const body = await readJson(req);
    if (!isRecord(body)) throw new PublicError(400, PUBLIC_CODES.invalidRequest, '请求体必须是对象');
    const idempotencyKey = req.headers['idempotency-key'];
    if (typeof idempotencyKey === 'string' && idempotencyKey.length > 0) {
      const existingId = deps.store.getIdempotency(idempotencyKey);
      if (existingId) {
        const existing = deps.store.getTask(existingId);
        if (existing) {
          sendJson(res, 200, existing);
          return true;
        }
      }
    }
    const sessionMode = body['sessionMode'];
    if (sessionMode !== undefined && sessionMode !== 'task' && sessionMode !== 'conversation') {
      throw new PublicError(400, PUBLIC_CODES.invalidRequest, 'sessionMode 只能是 task/conversation');
    }
    const timeoutMs = num(body['timeoutMs']);
    if (timeoutMs !== undefined && timeoutMs <= 0) {
      throw new PublicError(400, PUBLIC_CODES.invalidRequest, 'timeoutMs 必须大于 0');
    }
    const task = deps.tasks.dispatch({
      deviceId: requireString(body, 'deviceId', 128),
      agentType: requireString(body, 'agentType', 128),
      cwd: requireString(body, 'cwd', 2000),
      ...(optionalString(body, 'prompt', 200_000) !== undefined
        ? { prompt: optionalString(body, 'prompt', 200_000) as string }
        : {}),
      ...(optionalStringArray(body, 'args') !== undefined
        ? { args: optionalStringArray(body, 'args') as string[] }
        : {}),
      ...(timeoutMs !== undefined ? { timeoutMs } : {}),
      ...(bool(body['allowInteractive']) !== undefined
        ? { allowInteractive: bool(body['allowInteractive']) as boolean }
        : {}),
      ...(bool(body['captureDiff']) !== undefined
        ? { captureDiff: bool(body['captureDiff']) as boolean }
        : {}),
      ...(sessionMode === 'task' || sessionMode === 'conversation' ? { sessionMode } : {}),
      ...(parsePermissionMode(body['permissionMode']) !== undefined
        ? { permissionMode: parsePermissionMode(body['permissionMode']) as PermissionMode }
        : {}),
      ...(optionalString(body, 'requestedBy', 128) !== undefined
        ? { requestedBy: optionalString(body, 'requestedBy', 128) as string }
        : {}),
      ...(optionalString(body, 'purpose', 64) !== undefined
        ? { purpose: optionalString(body, 'purpose', 64) as string }
        : {}),
      ...(optionalString(body, 'serviceToken', 256) !== undefined
        ? { serviceToken: optionalString(body, 'serviceToken', 256) as string }
        : {}),
    });
    if (typeof idempotencyKey === 'string' && idempotencyKey.length > 0) {
      deps.store.putIdempotency(idempotencyKey, task.taskId);
    }
    sendJson(res, 201, task);
    return true;
  }

  const taskMatch = /^\/api\/tasks\/([^/]+)$/.exec(path);
  if (taskMatch && taskMatch[1] && method === 'GET') {
    const task = deps.store.getTask(taskMatch[1]);
    if (!task) throw new PublicError(404, PUBLIC_CODES.notFound, '任务不存在');
    const events = deps.store.listRecentEvents(task.taskId, 2000);
    sendJson(res, 200, {
      task,
      events,
      interactions: deps.store.listInteractions(task.taskId),
      lastEventId: deps.store.lastEventId(task.taskId),
    });
    return true;
  }

  const taskEventsMatch = /^\/api\/tasks\/([^/]+)\/events$/.exec(path);
  if (taskEventsMatch && taskEventsMatch[1] && method === 'GET') {
    const task = deps.store.getTask(taskEventsMatch[1]);
    if (!task) throw new PublicError(404, PUBLIC_CODES.notFound, '任务不存在');
    const afterId = Number(url.searchParams.get('afterId') ?? 0);
    const limit = Number(url.searchParams.get('limit') ?? 500);
    sendJson(res, 200, {
      events: deps.store.listEvents(task.taskId, Number.isFinite(afterId) ? afterId : 0, limit),
      lastEventId: deps.store.lastEventId(task.taskId),
    });
    return true;
  }

  const taskCancelMatch = /^\/api\/tasks\/([^/]+)\/cancel$/.exec(path);
  if (taskCancelMatch && taskCancelMatch[1] && method === 'POST') {
    const result = deps.tasks.cancel(taskCancelMatch[1]);
    sendJson(res, 202, { task: result.task, alreadySettled: result.alreadySettled });
    return true;
  }

  const taskSyncMatch = /^\/api\/tasks\/([^/]+)\/sync$/.exec(path);
  if (taskSyncMatch && taskSyncMatch[1] && method === 'POST') {
    const task = deps.store.getTask(taskSyncMatch[1]);
    if (!task) throw new PublicError(404, PUBLIC_CODES.notFound, '任务不存在');
    const body = await readJson(req);
    const afterEventSeq =
      isRecord(body) && typeof body['afterEventSeq'] === 'number'
        ? body['afterEventSeq']
        : (task.lastEventSeq ?? undefined);
    const requestId = deps.tasks.sync(task.deviceId, task.taskId, afterEventSeq);
    sendJson(res, 202, { ok: true, requestId });
    return true;
  }

  const interactionRespondMatch =
    /^\/api\/tasks\/([^/]+)\/interactions\/([^/]+)\/respond$/.exec(path);
  if (interactionRespondMatch && interactionRespondMatch[1] && interactionRespondMatch[2] && method === 'POST') {
    const body = await readJson(req);
    if (!isRecord(body)) {
      throw new PublicError(400, PUBLIC_CODES.invalidRequest, '请求体必须是对象');
    }
    const state = body['state'];
    if (state !== 'accepted' && state !== 'declined' && state !== 'cancelled') {
      throw new PublicError(
        400,
        PUBLIC_CODES.invalidRequest,
        'state 只能是 accepted/declined/cancelled',
      );
    }
    const rawPayload = body['payload'];
    if (rawPayload !== undefined && !isRecord(rawPayload)) {
      throw new PublicError(400, PUBLIC_CODES.invalidRequest, 'payload 必须是对象');
    }
    const result = deps.tasks.respondInteraction({
      taskId: interactionRespondMatch[1],
      requestId: interactionRespondMatch[2],
      state,
      ...(isRecord(rawPayload) ? { payload: rawPayload } : {}),
      ...(optionalString(body, 'responseId', 128)
        ? { responseId: optionalString(body, 'responseId', 128) as string }
        : {}),
      ...(optionalString(body, 'respondedBy', 128)
        ? { respondedBy: optionalString(body, 'respondedBy', 128) as string }
        : {}),
    });
    sendJson(res, 202, { ok: true, responseId: result.responseId });
    return true;
  }

  if (path === '/api/events' && method === 'GET') {
    return handleSse(req, res, deps);
  }

  if (path === '/metrics' && method === 'GET') {
    sendText(res, 200, renderMetrics(deps), 'text/plain; version=0.0.4; charset=utf-8');
    return true;
  }

  return false;
}

function handleSse(req: IncomingMessage, res: ServerResponse, deps: DashboardDeps): boolean {
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  });
  res.write('retry: 3000\n\n');
  const send = (name: string, data: unknown): void => {
    if (res.writableEnded) return;
    res.write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  send('snapshot', { overview: overviewOf(deps), devices: deps.devices.list() });

  const unsubscribe = deps.hub.subscribe((message) => {
    send(message.name, message.data);
  });
  const keepAlive = setInterval(() => {
    if (!res.writableEnded) res.write(': keepalive\n\n');
  }, 15_000);
  keepAlive.unref();

  const cleanup = (): void => {
    clearInterval(keepAlive);
    unsubscribe();
  };
  req.on('close', cleanup);
  res.on('close', cleanup);
  return true;
}

function renderMetrics(deps: DashboardDeps): string {
  const overview = overviewOf(deps);
  const lines: string[] = [
    '# HELP opc_devices_total Total bound devices',
    '# TYPE opc_devices_total gauge',
    `opc_devices_total ${overview.devices.total}`,
    '# HELP opc_devices_online Devices with a live hello',
    '# TYPE opc_devices_online gauge',
    `opc_devices_online ${overview.devices.online}`,
    '# HELP opc_tasks Tasks by state',
    '# TYPE opc_tasks gauge',
  ];
  for (const [status, count] of Object.entries(overview.tasks)) {
    lines.push(`opc_tasks{status="${status}"} ${count}`);
  }
  lines.push('# HELP opc_capacity Reported capacity per device');
  lines.push('# TYPE opc_capacity gauge');
  for (const device of deps.devices.list()) {
    const label = escapeHtml(device.deviceId);
    const capacity = device.capacity;
    if (!capacity) continue;
    lines.push(`opc_capacity{device="${label}",kind="running"} ${capacity.running ?? 0}`);
    lines.push(`opc_capacity{device="${label}",kind="queued"} ${capacity.queued ?? 0}`);
    lines.push(`opc_capacity{device="${label}",kind="max_tasks"} ${capacity.maxTasks}`);
    lines.push(`opc_capacity{device="${label}",kind="max_queued"} ${capacity.maxQueued}`);
  }
  lines.push('');
  return lines.join('\n');
}
