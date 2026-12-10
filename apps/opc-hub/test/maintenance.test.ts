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

async function setup(methods: string[] = ['projects.scan'], autoScanOnConnect = false) {
  const app = await startTestApp({ autoScanOnConnect });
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
  it('auto scans capability status and projects after hello', async () => {
    const { app, deviceId, bridge } = await setup(
      ['capabilities.status', 'projects.scan'],
      true,
    );

    const commands = [await bridge.waitFor('plugin'), await bridge.waitFor('plugin')];
    const statusCommand = commands.find(
      (command) => command['pluginMethod'] === 'capabilities.status',
    );
    const scanCommand = commands.find(
      (command) => command['pluginMethod'] === 'projects.scan',
    );
    expect(statusCommand).toBeTruthy();
    expect(scanCommand).toBeTruthy();

    bridge.send({
      type: 'plugin_result',
      plugin: 'opc',
      pluginVersion: 1,
      pluginMethod: 'capabilities.status',
      requestId: String(statusCommand?.['requestId']),
      ok: true,
      result: {
        ok: true,
        problems: [],
        installed: {
          version: '0.2.1',
          release: '0.2.1',
          ref: 'dev',
          commit: 'dev',
          installedAt: new Date().toISOString(),
          targets: { cli: true, assistants: { opencode: {} } },
        },
      },
    });
    bridge.send({
      type: 'plugin_result',
      plugin: 'opc',
      pluginVersion: 1,
      pluginMethod: 'projects.scan',
      requestId: String(scanCommand?.['requestId']),
      ok: true,
      result: {
        kind: 'scan',
        version: 1,
        generatedAt: new Date().toISOString(),
        home: '/home/test',
        roots: ['/tmp'],
        projects: [
          {
            path: '/tmp/auto-project',
            name: 'auto-project',
            exists: true,
            confidence: 'high',
            agents: [{ kind: 'opencode' }],
            evidence: ['test'],
            lastUsedAt: new Date().toISOString(),
          },
          {
            path: '/tmp/medium-project',
            name: 'medium-project',
            exists: true,
            confidence: 'medium',
            agents: [{ kind: 'codebuddy' }],
            evidence: ['test'],
            lastUsedAt: new Date().toISOString(),
          },
          {
            path: '/tmp/gone-project',
            name: 'gone-project',
            exists: false,
            confidence: 'low',
            agents: [{ kind: 'opencode' }],
            evidence: ['test'],
            lastUsedAt: new Date().toISOString(),
          },
        ],
        sources: [],
        warnings: [],
        truncated: false,
      },
    });

    await waitFor(async () => {
      const response = await fetch(`${app.url}/api/devices/${deviceId}`);
      const body = await json<{
        capability: { status: string; version: string | null };
        projects: Array<{ cwd: string; source: string; id: string }>;
      }>(response);
      return (
        body.capability.status === 'installed' &&
        body.capability.version === '0.2.1' &&
        body.projects.some((project) => project.cwd === '/tmp/auto-project') &&
        body.projects.some((project) => project.cwd === '/tmp/medium-project')
      );
    });

    const detailResponse = await fetch(`${app.url}/api/devices/${deviceId}`);
    const detail = await json<{
      projects: Array<{ id: string; cwd: string; source: string }>;
      projectCandidates: Array<{ path: string; imported: boolean }>;
    }>(detailResponse);
    const project = detail.projects.find((item) => item.cwd === '/tmp/auto-project');
    expect(project?.source).toBe('auto-scan');
    expect(detail.projects.some((item) => item.cwd === '/tmp/medium-project')).toBe(true);
    expect(detail.projects.some((item) => item.cwd === '/tmp/gone-project')).toBe(false);
    expect(detail.projectCandidates.some((item) => item.path === '/tmp/auto-project')).toBe(true);
    expect(detail.projectCandidates.find((item) => item.path === '/tmp/auto-project')?.imported).toBe(
      true,
    );
    expect(detail.projectCandidates.find((item) => item.path === '/tmp/medium-project')?.imported).toBe(
      true,
    );
    expect(detail.projectCandidates.find((item) => item.path === '/tmp/gone-project')?.imported).toBe(
      false,
    );

    const projectDetailResponse = await fetch(
      `${app.url}/api/projects/${encodeURIComponent(project?.id ?? '')}/detail`,
    );
    const projectDetail = await json<{
      project: { id: string; cwd: string };
      device: { deviceId: string };
      tasks: unknown[];
    }>(projectDetailResponse);
    expect(projectDetail.project.id).toBe(project?.id);
    expect(projectDetail.device.deviceId).toBe(deviceId);
    expect(Array.isArray(projectDetail.tasks)).toBe(true);
  });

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
