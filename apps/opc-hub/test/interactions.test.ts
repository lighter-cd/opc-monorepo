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

interface InteractionView {
  requestId: string;
  taskId: string;
  kind: string;
  state: string;
  requestState: string | null;
  responseStatus: string | null;
  errorCode: string | null;
  resultSeq: number | null;
  payload: Record<string, unknown>;
  result: Record<string, unknown> | null;
}

interface TaskDetail {
  task: { taskId: string; status: string; phase: string | null };
  interactions: InteractionView[];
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

async function detail(url: string, taskId: string): Promise<TaskDetail> {
  const response = await fetch(`${url}/api/tasks/${taskId}`);
  return json<TaskDetail>(response);
}

function hello(
  deviceId: string,
  options: { capabilities?: string[]; interactionEnabled?: boolean } = {},
): Record<string, unknown> {
  return {
    type: 'hello',
    protocolVersion: 1,
    deviceId,
    cliVersion: '1.0.0-test',
    platform: 'linux',
    hostname: 'interaction-host',
    capabilities: options.capabilities ?? ['task-interaction', 'permission-mode'],
    capacity: { maxTasks: 3, maxQueued: 5 },
    execution: {
      permissionPolicy: 'default',
      externalSandbox: false,
      interactionEnabled: options.interactionEnabled ?? true,
      interactionTimeoutMs: 60_000,
      maxInteractionsPerTask: 4,
    },
  };
}

const agents = [
  {
    kind: 'opencode',
    display: 'opencode',
    status: 'ready',
    capability: 'interactive_only',
    version: '2.0.0',
    steps: true,
    executionModes: [
      {
        mode: 'headless',
        permissionModes: ['default', 'full'],
        interactionKinds: [],
        feedKinds: ['messages', 'steps'],
        continuation: 'resume-session',
      },
      {
        mode: 'acp-stdio',
        permissionModes: ['default'],
        interactionKinds: ['permission', 'form'],
        feedKinds: ['messages', 'steps'],
        continuation: 'native-session',
      },
    ],
  },
];

async function setup(options: { capabilities?: string[]; interactionEnabled?: boolean } = {}): Promise<{
  app: TestApp;
  bridge: Awaited<ReturnType<typeof connectFakeBridge>>;
  deviceId: string;
  taskId: string;
}> {
  const app = await start();
  const device = await bindDevice(app.url, { deviceId: newDeviceId('a') });
  const bridge = await connectFakeBridge(app.url, device);
  bridge.send(hello(device.deviceId, options));
  bridge.send({ type: 'agent_list', agents, scannedAt: new Date().toISOString() });
  await waitFor(async () => {
    const response = await fetch(`${app.url}/api/devices`);
    const body = await json<{ devices: Array<{ deviceId: string; online: boolean }> }>(response);
    return body.devices.some((item) => item.deviceId === device.deviceId && item.online);
  });

  const created = await fetch(`${app.url}/api/tasks`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      deviceId: device.deviceId,
      agentType: 'opencode',
      cwd: '/tmp',
      prompt: 'list files',
      allowInteractive: true,
      permissionMode: 'default',
    }),
  });
  expect(created.status).toBe(201);
  const task = await json<{ taskId: string }>(created);
  const command = await bridge.waitFor('run_task');
  expect(command['allowInteractive']).toBe(true);
  return { app, bridge, deviceId: device.deviceId, taskId: task.taskId };
}

async function requestInteraction(
  app: TestApp,
  bridge: Awaited<ReturnType<typeof connectFakeBridge>>,
  taskId: string,
  request: Record<string, unknown>,
): Promise<void> {
  const requestId = String(request['requestId']);
  bridge.send({ type: 'task_interaction_request', taskId, ...request });
  await waitFor(async () =>
    (await detail(app.url, taskId)).interactions.some((item) => item.requestId === requestId),
  );
}

describe('task interaction response', () => {
  it('sends a permission response and stores the bridge result', async () => {
    const { app, bridge, taskId } = await setup();
    await requestInteraction(app, bridge, taskId, {
      requestId: 'ir_perm_1',
      kind: 'permission',
      turnId: 'turn_1',
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      payload: {
        toolCall: { title: 'Bash' },
        options: [
          { optionId: 'accept', kind: 'allow_once', name: '允许一次' },
          { optionId: 'decline', kind: 'reject_once', name: '拒绝' },
        ],
      },
      eventSeq: 1,
    });

    const pending = (await detail(app.url, taskId)).interactions[0];
    expect(pending).toMatchObject({
      requestId: 'ir_perm_1',
      kind: 'permission',
      state: 'pending',
      requestState: 'pending',
    });
    expect(pending?.payload['options']).toHaveLength(2);

    const respond = await fetch(
      `${app.url}/api/tasks/${taskId}/interactions/ir_perm_1/respond`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          state: 'accepted',
          payload: { optionId: 'accept' },
          responseId: 'rs_perm_1',
        }),
      },
    );
    expect(respond.status).toBe(202);
    expect(await json<{ ok: boolean; responseId: string }>(respond)).toEqual({
      ok: true,
      responseId: 'rs_perm_1',
    });

    const command = await bridge.waitFor('task_interaction_response');
    expect(command).toMatchObject({
      taskId,
      requestId: 'ir_perm_1',
      responseId: 'rs_perm_1',
      state: 'accepted',
      payload: { optionId: 'accept' },
    });

    bridge.send({
      type: 'task_interaction_result',
      taskId,
      requestId: 'ir_perm_1',
      state: 'accepted',
      requestState: 'resolved',
      responseStatus: 'accepted',
      responseId: 'rs_perm_1',
      resultSeq: 1,
      resolution: { state: 'accepted', optionId: 'accept' },
      at: new Date().toISOString(),
    });
    await waitFor(async () => {
      const interaction = (await detail(app.url, taskId)).interactions[0];
      return interaction?.requestState === 'resolved';
    });
    const resolved = (await detail(app.url, taskId)).interactions[0];
    expect(resolved).toMatchObject({
      state: 'accepted',
      requestState: 'resolved',
      responseStatus: 'accepted',
      resultSeq: 1,
      responseId: 'rs_perm_1',
    });
    expect(resolved?.result).toEqual({ state: 'accepted', optionId: 'accept' });

    const again = await fetch(
      `${app.url}/api/tasks/${taskId}/interactions/ir_perm_1/respond`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ state: 'accepted', payload: { optionId: 'decline' } }),
      },
    );
    expect(again.status).toBe(409);
  });

  it('sends a form response without persisting form content', async () => {
    const { app, bridge, taskId } = await setup();
    await requestInteraction(app, bridge, taskId, {
      requestId: 'ir_form_1',
      kind: 'form',
      payload: {
        message: '选择目标环境',
        requestedSchema: {
          type: 'object',
          properties: {
            env: { type: 'string', description: '环境名' },
            dryRun: { type: 'boolean' },
          },
          required: ['env'],
        },
      },
    });

    const respond = await fetch(
      `${app.url}/api/tasks/${taskId}/interactions/ir_form_1/respond`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          state: 'accepted',
          payload: { content: { env: 'prod', dryRun: true } },
        }),
      },
    );
    expect(respond.status).toBe(202);
    const command = await bridge.waitFor('task_interaction_response');
    expect(command).toMatchObject({
      taskId,
      requestId: 'ir_form_1',
      state: 'accepted',
      payload: { content: { env: 'prod', dryRun: true } },
    });

    bridge.send({
      type: 'task_interaction_result',
      taskId,
      requestId: 'ir_form_1',
      state: 'accepted',
      requestState: 'resolved',
      responseStatus: 'accepted',
      resultSeq: 1,
      resolution: { action: 'accept', fieldNames: ['dryRun', 'env'] },
      at: new Date().toISOString(),
    });
    await waitFor(async () => {
      const interaction = (await detail(app.url, taskId)).interactions[0];
      return interaction?.requestState === 'resolved';
    });
    const resolved = (await detail(app.url, taskId)).interactions[0];
    expect(resolved?.result).toEqual({ action: 'accept', fieldNames: ['dryRun', 'env'] });
    expect(JSON.stringify(resolved?.result)).not.toContain('prod');
  });

  it('keeps an invalid response retryable when bridge leaves the request pending', async () => {
    const { app, bridge, taskId } = await setup();
    await requestInteraction(app, bridge, taskId, {
      requestId: 'ir_retry_1',
      kind: 'permission',
      payload: {
        options: [{ optionId: 'accept', kind: 'allow_once', name: '允许一次' }],
      },
    });

    bridge.send({
      type: 'task_interaction_result',
      taskId,
      requestId: 'ir_retry_1',
      state: 'failed',
      requestState: 'pending',
      responseStatus: 'invalid',
      errorCode: 'interaction_invalid_response',
      resultSeq: 1,
      at: new Date().toISOString(),
    });
    await waitFor(async () => {
      const interaction = (await detail(app.url, taskId)).interactions[0];
      return interaction?.state === 'failed';
    });
    const failed = (await detail(app.url, taskId)).interactions[0];
    expect(failed).toMatchObject({
      state: 'failed',
      requestState: 'pending',
      errorCode: 'interaction_invalid_response',
    });

    const retry = await fetch(
      `${app.url}/api/tasks/${taskId}/interactions/ir_retry_1/respond`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          state: 'accepted',
          payload: { optionId: 'accept' },
          responseId: 'rs_retry_1',
        }),
      },
    );
    expect(retry.status).toBe(202);
    expect((await bridge.waitFor('task_interaction_response'))['responseId']).toBe('rs_retry_1');
  });

  it('rejects invalid state and missing permission optionId', async () => {
    const { app, bridge, taskId } = await setup();
    await requestInteraction(app, bridge, taskId, {
      requestId: 'ir_perm_2',
      kind: 'permission',
      payload: { options: [{ optionId: 'accept', kind: 'allow_once', name: '允许一次' }] },
    });

    const badState = await fetch(
      `${app.url}/api/tasks/${taskId}/interactions/ir_perm_2/respond`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ state: 'approve' }),
      },
    );
    expect(badState.status).toBe(400);

    const missingOption = await fetch(
      `${app.url}/api/tasks/${taskId}/interactions/ir_perm_2/respond`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ state: 'accepted', payload: {} }),
      },
    );
    expect(missingOption.status).toBe(400);
  });

  it('rejects a form response without content', async () => {
    const { app, bridge, taskId } = await setup();
    await requestInteraction(app, bridge, taskId, {
      requestId: 'ir_form_2',
      kind: 'form',
      payload: { requestedSchema: { type: 'object', properties: {} } },
    });

    const missingContent = await fetch(
      `${app.url}/api/tasks/${taskId}/interactions/ir_form_2/respond`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ state: 'accepted', payload: {} }),
      },
    );
    expect(missingContent.status).toBe(400);
  });

  it('rejects responses when the device is offline or the interaction is terminal', async () => {
    const { app, bridge, taskId, deviceId } = await setup();
    await requestInteraction(app, bridge, taskId, {
      requestId: 'ir_perm_3',
      kind: 'permission',
      payload: { options: [{ optionId: 'accept', kind: 'allow_once', name: '允许一次' }] },
    });

    bridge.close();
    await waitFor(async () => {
      const response = await fetch(`${app.url}/api/devices`);
      const body = await json<{ devices: Array<{ deviceId: string; online: boolean }> }>(response);
      return body.devices.some((item) => item.deviceId === deviceId && !item.online);
    });
    const offline = await fetch(
      `${app.url}/api/tasks/${taskId}/interactions/ir_perm_3/respond`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ state: 'accepted', payload: { optionId: 'accept' } }),
      },
    );
    expect(offline.status).toBe(409);
  });
});

describe('interactive dispatch validation', () => {
  it('rejects interactive tasks without the task-interaction capability', async () => {
    const app = await start();
    const device = await bindDevice(app.url, { deviceId: newDeviceId('b') });
    const bridge = await connectFakeBridge(app.url, device);
    bridge.send(hello(device.deviceId, { capabilities: [] }));
    bridge.send({ type: 'agent_list', agents, scannedAt: new Date().toISOString() });
    await waitFor(async () => {
      const response = await fetch(`${app.url}/api/devices`);
      const body = await json<{ devices: Array<{ deviceId: string; online: boolean }> }>(response);
      return body.devices.some((item) => item.deviceId === device.deviceId && item.online);
    });

    const created = await fetch(`${app.url}/api/tasks`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        deviceId: device.deviceId,
        agentType: 'opencode',
        cwd: '/tmp',
        prompt: 'hello',
        allowInteractive: true,
      }),
    });
    expect(created.status).toBe(400);
    expect((await json<{ code: string }>(created)).code).toBe('capability_missing');
  });

  it('rejects interactive tasks when interaction_enabled is false', async () => {
    const app = await start();
    const device = await bindDevice(app.url, { deviceId: newDeviceId('c') });
    const bridge = await connectFakeBridge(app.url, device);
    bridge.send(hello(device.deviceId, { interactionEnabled: false }));
    bridge.send({ type: 'agent_list', agents, scannedAt: new Date().toISOString() });
    await waitFor(async () => {
      const response = await fetch(`${app.url}/api/devices`);
      const body = await json<{ devices: Array<{ deviceId: string; online: boolean }> }>(response);
      return body.devices.some((item) => item.deviceId === device.deviceId && item.online);
    });

    const created = await fetch(`${app.url}/api/tasks`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        deviceId: device.deviceId,
        agentType: 'opencode',
        cwd: '/tmp',
        prompt: 'hello',
        allowInteractive: true,
      }),
    });
    expect(created.status).toBe(400);
    expect((await json<{ code: string }>(created)).code).toBe('capability_missing');
  });

  it('rejects full + interactive and interactive without a prompt', async () => {
    const app = await start();
    const device = await bindDevice(app.url, { deviceId: newDeviceId('d') });
    const bridge = await connectFakeBridge(app.url, device);
    bridge.send(hello(device.deviceId));
    bridge.send({ type: 'agent_list', agents, scannedAt: new Date().toISOString() });
    await waitFor(async () => {
      const response = await fetch(`${app.url}/api/devices`);
      const body = await json<{ devices: Array<{ deviceId: string; online: boolean }> }>(response);
      return body.devices.some((item) => item.deviceId === device.deviceId && item.online);
    });

    const full = await fetch(`${app.url}/api/tasks`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        deviceId: device.deviceId,
        agentType: 'opencode',
        cwd: '/tmp',
        prompt: 'hello',
        allowInteractive: true,
        permissionMode: 'full',
      }),
    });
    expect(full.status).toBe(400);

    const noPrompt = await fetch(`${app.url}/api/tasks`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        deviceId: device.deviceId,
        agentType: 'opencode',
        cwd: '/tmp',
        allowInteractive: true,
      }),
    });
    expect(noPrompt.status).toBe(400);
  });
});
