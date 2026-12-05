import { afterEach, describe, expect, it } from 'vitest';
import {
  bindDevice,
  connectFakeBridge,
  json,
  newDeviceId,
  startTestApp,
  waitFor,
  type TestApp,
} from './helpers/app.js';

interface DeviceView {
  deviceId: string;
  hostname: string;
  online: boolean;
  lastSeenAt: string;
  agents: Array<{ kind: string; display: string; status: string }>;
  capacity: { maxTasks: number; maxQueued: number } | null;
}

interface TaskView {
  taskId: string;
  status: string;
  phase: string | null;
  result: string | null;
  lost: boolean;
  lastEventSeq: number | null;
}

const apps: TestApp[] = [];

afterEach(async () => {
  while (apps.length > 0) {
    const app = apps.pop();
    if (app) await app.close();
  }
});

async function start(): Promise<TestApp> {
  const app = await startTestApp();
  apps.push(app);
  return app;
}

async function devices(url: string): Promise<DeviceView[]> {
  const response = await fetch(`${url}/api/devices`);
  const body = await json<{ devices: DeviceView[] }>(response);
  return body.devices;
}

async function getTask(
  url: string,
  taskId: string,
): Promise<{ task: TaskView; events: Array<{ type: string }> }> {
  const response = await fetch(`${url}/api/tasks/${taskId}`);
  return json(response);
}

async function online(url: string, deviceId: string): Promise<boolean> {
  return (await devices(url)).some((device) => device.deviceId === deviceId && device.online);
}

function hello(deviceId: string, hostname: string, capabilities: string[] = []): Record<string, unknown> {
  return {
    type: 'hello',
    protocolVersion: 1,
    deviceId,
    cliVersion: '1.2.3',
    platform: 'linux',
    hostname,
    capabilities,
    capacity: { maxTasks: 3, maxQueued: 5 },
    execution: {
      permissionPolicy: 'default',
      externalSandbox: false,
      interactionEnabled: false,
      interactionTimeoutMs: 60_000,
      maxInteractionsPerTask: 3,
    },
  };
}

describe('WebSocket gateway', () => {
  it('authenticates hello, tracks agents/capacity, and dispatches a task', async () => {
    const app = await start();
    const device = await bindDevice(app.url, {
      deviceId: newDeviceId('b'),
      hostname: 'integration-host',
    });
    const bridge = await connectFakeBridge(app.url, device);

    bridge.send(
      hello(device.deviceId, 'integration-host', [
        'capacity',
        'task-step',
        'session-multi-turn',
        'permission-mode',
      ]),
    );
    bridge.send({
      type: 'agent_list',
      agents: [
        {
          kind: 'codex',
          display: 'Codex',
          status: 'ready',
          capability: 'non_interactive',
          version: '9.9.9',
          steps: true,
        },
      ],
      scannedAt: new Date().toISOString(),
    });

    await waitFor(async () => online(app.url, device.deviceId));
    const [view] = await devices(app.url);
    expect(view?.agents).toHaveLength(1);
    expect(view?.capacity).toEqual(expect.objectContaining({ maxTasks: 3, maxQueued: 5 }));

    const beforeHeartbeat = view?.lastSeenAt;
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    bridge.ping();
    await waitFor(async () => {
      const current = (await devices(app.url)).find((item) => item.deviceId === device.deviceId);
      return Boolean(current?.lastSeenAt && current.lastSeenAt !== beforeHeartbeat);
    });

    const created = await fetch(`${app.url}/api/tasks`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        deviceId: device.deviceId,
        agentType: 'codex',
        cwd: '/tmp',
        prompt: 'hello',
      }),
    });
    expect(created.status).toBe(201);
    const task = await json<TaskView>(created);
    const runTask = await bridge.waitFor('run_task');
    expect(runTask['taskId']).toBe(task.taskId);
    expect(runTask['args']).toEqual([]);

    bridge.send({
      type: 'task_status',
      taskId: task.taskId,
      status: 'running',
      phase: 'running',
      eventSeq: 1,
    });
    bridge.send({
      type: 'task_log',
      taskId: task.taskId,
      stream: 'stdout',
      data: 'hello world\n',
      isAnsi: true,
      eventSeq: 2,
    });
    bridge.send({
      type: 'task_status',
      taskId: task.taskId,
      status: 'success',
      exitCode: 0,
      result: 'done',
      eventSeq: 3,
    });

    await waitFor(async () => (await getTask(app.url, task.taskId)).task.status === 'success');
    const detail = await getTask(app.url, task.taskId);
    expect(detail.task.result).toBe('done');
    expect(detail.events.map((event) => event.type)).toEqual([
      'task_status',
      'task_log',
      'task_status',
    ]);

    // 终态粘滞：迟到的 running 不得回退状态。
    bridge.send({ type: 'task_status', taskId: task.taskId, status: 'running', phase: 'running' });
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect((await getTask(app.url, task.taskId)).task.status).toBe('success');

    bridge.close();
    await waitFor(async () => !(await online(app.url, device.deviceId)));
  });

  it('rejects a bad hello protocol version with 4400', async () => {
    const app = await start();
    const device = await bindDevice(app.url, { deviceId: newDeviceId('c') });
    const bridge = await connectFakeBridge(app.url, device);
    bridge.send({
      type: 'hello',
      protocolVersion: 2,
      deviceId: device.deviceId,
      cliVersion: '1.0.0',
      platform: 'linux',
      hostname: 'bad-hello',
    });
    const closed = await bridge.closed;
    expect(closed.code).toBe(4400);
    expect(closed.reason).toBe('protocol_incompatible');
  });

  it('rejects an invalid token with 4401 so the bridge can refresh', async () => {
    const app = await start();
    const device = await bindDevice(app.url, { deviceId: newDeviceId('d') });
    const bridge = await connectFakeBridge(app.url, device, 'abt_wrong');
    const closed = await bridge.closed;
    expect(closed.code).toBe(4401);
  });

  it('supports scan, cancel, snapshots and records a disconnect note', async () => {
    const app = await start();
    const device = await bindDevice(app.url, { deviceId: newDeviceId('e') });
    const bridge = await connectFakeBridge(app.url, device);
    bridge.send(hello(device.deviceId, 'scan-host', ['capacity']));
    bridge.send({ type: 'agent_list', agents: [], scannedAt: new Date().toISOString() });
    await waitFor(async () => online(app.url, device.deviceId));

    const scan = await fetch(`${app.url}/api/devices/${device.deviceId}/scan`, {
      method: 'POST',
    });
    expect(scan.status).toBe(202);
    const scanCommand = await bridge.waitFor('scan');
    expect(typeof scanCommand['requestId']).toBe('string');

    const created = await fetch(`${app.url}/api/tasks`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ deviceId: device.deviceId, agentType: 'codex', cwd: '/tmp' }),
    });
    const task = await json<TaskView>(created);
    await bridge.waitFor('run_task');
    bridge.send({
      type: 'task_status',
      taskId: task.taskId,
      status: 'running',
      phase: 'running',
    });
    await waitFor(async () => (await getTask(app.url, task.taskId)).task.phase === 'running');

    const cancel = await fetch(`${app.url}/api/tasks/${task.taskId}/cancel`, { method: 'POST' });
    expect(cancel.status).toBe(202);
    const cancelCommand = await bridge.waitFor('cancel_task');
    expect(cancelCommand['taskId']).toBe(task.taskId);

    bridge.send({
      type: 'task_snapshot',
      taskId: task.taskId,
      requestId: 'req_snap',
      found: true,
      events: [
        {
          eventSeq: 10,
          type: 'task_log',
          at: new Date().toISOString(),
          payload: { stream: 'stdout', data: 'backfilled\n' },
        },
      ],
      latestEventSeq: 10,
    });
    await waitFor(async () => (await getTask(app.url, task.taskId)).task.lastEventSeq === 10);

    bridge.close();
    await waitFor(async () => !(await online(app.url, device.deviceId)));
    const detail = await getTask(app.url, task.taskId);
    expect(detail.events.some((event) => event.type === 'platform_note')).toBe(true);
  });
});
