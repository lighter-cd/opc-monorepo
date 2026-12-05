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

const apps: TestApp[] = [];

afterEach(async () => {
  while (apps.length > 0) {
    const app = apps.pop();
    if (app) await app.close();
  }
});

interface MaintenanceRequest {
  id: string;
  method: string;
  status: string;
  params: Record<string, unknown>;
  result: unknown;
  errorCode: string | null;
  approvedBy: string | null;
  retryOf: string | null;
  errorMessage: string | null;
}

async function setup(methods: string[] = ['projects.scan']) {
  const app = await startTestApp();
  apps.push(app);
  const device = await bindDevice(app.url, { deviceId: newDeviceId('a'), hostname: 'maint-host' });
  const bridge = await connectFakeBridge(app.url, device);
  bridge.send({
    type: 'hello',
    protocolVersion: 1,
    deviceId: device.deviceId,
    cliVersion: '1.0.0',
    platform: 'linux',
    hostname: 'maint-host',
    capabilities: ['device-maintenance'],
    plugins: [{ id: 'opc', version: 1, methods }],
  });
  await waitFor(async () => {
    const response = await fetch(`${app.url}/api/devices`);
    const body = await json<{ devices: Array<{ deviceId: string; online: boolean }> }>(response);
    return body.devices.some((item) => item.deviceId === device.deviceId && item.online);
  });
  return { app, deviceId: device.deviceId, bridge };
}

async function startRequest(
  app: TestApp,
  deviceId: string,
  body: Record<string, unknown>,
): Promise<{ status: number; request?: MaintenanceRequest }> {
  const response = await fetch(`${app.url}/api/devices/${deviceId}/maintenance`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const payload = (await response.json()) as { request?: MaintenanceRequest };
  return { status: response.status, ...(payload.request ? { request: payload.request } : {}) };
}

async function getRequest(app: TestApp, id: string): Promise<MaintenanceRequest> {
  const response = await fetch(`${app.url}/api/maintenance/${id}`);
  expect(response.status).toBe(200);
  const body = await json<{ request: MaintenanceRequest }>(response);
  return body.request;
}

describe('maintenance plugin entry', () => {
  it('sends an plugin, persists the request and stores the result', async () => {
    const { app, deviceId, bridge } = await setup();
    const { status, request } = await startRequest(app, deviceId, {
      method: 'projects.scan',
      params: { roots: ['/tmp'] },
      purpose: 'test',
    });
    expect(status).toBe(202);
    expect(request?.status).toBe('pending');

    const command = await bridge.waitFor('plugin');
    expect(command['plugin']).toBe('opc');
    expect(command['pluginVersion']).toBe(1);
    expect(command['pluginMethod']).toBe('projects.scan');
    expect(command['requestId']).toBe(request?.id);
    expect(command['params']).toEqual({ roots: ['/tmp'] });

    bridge.send({
      type: 'plugin_result',
      plugin: 'opc',
      pluginVersion: 1,
      pluginMethod: 'projects.scan',
      requestId: String(command['requestId']),
      ok: true,
      result: { kind: 'scan', version: 1, projects: [] },
    });

    await waitFor(async () => (await getRequest(app, request!.id)).status === 'success');
    const stored = await getRequest(app, request!.id);
    expect(stored.result).toEqual({ kind: 'scan', version: 1, projects: [] });
    expect(stored.errorCode).toBeNull();
  });

  it('stores bridge failures as failed requests', async () => {
    const { app, deviceId, bridge } = await setup();
    const { request } = await startRequest(app, deviceId, { method: 'projects.scan' });
    const command = await bridge.waitFor('plugin');
    bridge.send({
      type: 'plugin_result',
      plugin: 'opc',
      pluginVersion: 1,
      pluginMethod: 'projects.scan',
      requestId: String(command['requestId']),
      ok: false,
      error: { code: 'scan_failed', message: 'boom' },
    });
    await waitFor(async () => (await getRequest(app, request!.id)).status === 'failed');
    const stored = await getRequest(app, request!.id);
    expect(stored.errorCode).toBe('scan_failed');
  });

  it('rejects methods the device did not declare', async () => {
    const { app, deviceId, bridge } = await setup(['projects.scan']);
    const { status } = await startRequest(app, deviceId, {
      method: 'capabilities.install',
      params: {},
      confirm: true,
    });
    expect(status).toBe(400);
    expect(bridge.sent.some((item) => item['type'] === 'plugin')).toBe(false);
  });

  it('queues destructive methods for approval before touching the device', async () => {
    const { app, deviceId, bridge } = await setup(['projects.forget', 'capabilities.install']);

    const forget = await startRequest(app, deviceId, {
      method: 'projects.forget',
      params: { paths: ['/tmp/demo'], sources: ['all'], apply: true },
    });
    expect(forget.status).toBe(202);
    expect(forget.request?.status).toBe('awaiting_approval');
    expect(forget.request?.approvedBy).toBeNull();
    expect(bridge.sent.some((item) => item['type'] === 'plugin')).toBe(false);

    const dryRun = await startRequest(app, deviceId, {
      method: 'projects.forget',
      params: { paths: ['/tmp/demo'], sources: ['all'], apply: false },
    });
    expect(dryRun.status).toBe(202);
    expect(dryRun.request?.status).toBe('pending');
    await bridge.waitFor('plugin');

    const install = await startRequest(app, deviceId, {
      method: 'capabilities.install',
      params: { ref: 'dev', commit: 'a'.repeat(40), targets: 'auto' },
    });
    expect(install.status).toBe(202);
    expect(install.request?.status).toBe('awaiting_approval');
    expect(bridge.sent.filter((item) => item['type'] === 'plugin')).toHaveLength(1);
  });

  it('dispatches an approved request and records the approver', async () => {
    const { app, deviceId, bridge } = await setup(['capabilities.install']);
    const { request } = await startRequest(app, deviceId, {
      method: 'capabilities.install',
      params: { ref: 'dev', commit: 'b'.repeat(40), targets: 'auto' },
    });
    expect(request?.status).toBe('awaiting_approval');

    const response = await fetch(`${app.url}/api/maintenance/${request!.id}/approve`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ timeoutMs: 30_000 }),
    });
    expect(response.status).toBe(202);
    const approved = await json<{ request: MaintenanceRequest }>(response);
    expect(approved.request.status).toBe('pending');
    expect(approved.request.approvedBy).toBe('opc-hub-admin');

    const command = await bridge.waitFor('plugin');
    expect(command['pluginMethod']).toBe('capabilities.install');
    expect(command['timeoutMs']).toBe(30_000);
    bridge.send({
      type: 'plugin_result',
      plugin: 'opc',
      pluginVersion: 1,
      pluginMethod: 'capabilities.install',
      requestId: String(command['requestId']),
      ok: true,
      result: { ok: true, scope: 'project', release: '0.1.0', commit: 'a'.repeat(40), targets: ['opencode'], cli: true },
    });
    await waitFor(async () => (await getRequest(app, request!.id)).status === 'success');
    const capability = await json<{ capability: { status: string; release: string | null } }>(
      await fetch(`${app.url}/api/devices/${deviceId}/capabilities`),
    );
    expect(capability.capability.status).toBe('installed');
    expect(capability.capability.release).toBe('0.1.0');
  });

  it('rejects a pending approval without contacting the device', async () => {
    const { app, deviceId, bridge } = await setup(['capabilities.rollback']);
    const { request } = await startRequest(app, deviceId, {
      method: 'capabilities.rollback',
      params: { to: 'dev' },
    });
    expect(request?.status).toBe('awaiting_approval');

    const response = await fetch(`${app.url}/api/maintenance/${request!.id}/reject`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ reason: '变更窗口已关闭' }),
    });
    expect(response.status).toBe(200);
    const rejected = await json<{ request: MaintenanceRequest }>(response);
    expect(rejected.request.status).toBe('cancelled');
    expect(rejected.request.errorCode).toBe('approval_rejected');
    expect(rejected.request.errorMessage).toBe('变更窗口已关闭');
    expect(bridge.sent.some((item) => item['type'] === 'plugin')).toBe(false);
  });

  it('validates dangerous parameters before queueing', async () => {
    const { app, deviceId } = await setup(['projects.forget', 'capabilities.install']);
    const relative = await startRequest(app, deviceId, {
      method: 'projects.forget',
      params: { paths: ['relative/path'], apply: false },
    });
    expect(relative.status).toBe(400);

    const badCommit = await startRequest(app, deviceId, {
      method: 'capabilities.install',
      params: { ref: 'dev', commit: 'xyz' },
    });
    expect(badCommit.status).toBe(400);
  });

  it('retries a finished request as a new record', async () => {
    const { app, deviceId, bridge } = await setup();
    const { request } = await startRequest(app, deviceId, { method: 'projects.scan' });
    const command = await bridge.waitFor('plugin');
    bridge.send({
      type: 'plugin_result',
      plugin: 'opc',
      pluginVersion: 1,
      pluginMethod: 'projects.scan',
      requestId: String(command['requestId']),
      ok: false,
      error: { code: 'scan_failed', message: 'boom' },
    });
    await waitFor(async () => (await getRequest(app, request!.id)).status === 'failed');

    const retryResponse = await fetch(`${app.url}/api/maintenance/${request!.id}/retry`, {
      method: 'POST',
    });
    expect(retryResponse.status).toBe(202);
    const retried = await json<{ request: MaintenanceRequest }>(retryResponse);
    expect(retried.request.id).not.toBe(request!.id);
    expect(retried.request.retryOf).toBe(request!.id);
    expect(retried.request.status).toBe('pending');
    await bridge.waitFor('plugin');
  });

  it('cancels pending requests when the device disconnects', async () => {
    const { app, deviceId, bridge } = await setup();
    const { request } = await startRequest(app, deviceId, { method: 'projects.scan' });
    await bridge.waitFor('plugin');
    bridge.close();
    await waitFor(async () => (await getRequest(app, request!.id)).status === 'cancelled');
    const stored = await getRequest(app, request!.id);
    expect(stored.errorCode).toBe('device_offline');
  });
});
