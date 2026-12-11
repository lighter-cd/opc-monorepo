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

interface ProjectView {
  id: string;
  name: string;
  cwd: string;
  deviceId: string;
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

function hello(deviceId: string): Record<string, unknown> {
  return {
    type: 'hello',
    protocolVersion: 1,
    deviceId,
    cliVersion: '1.0.0-test',
    platform: 'linux',
    hostname: 'profile-host',
    capabilities: ['capacity'],
    plugins: [
      {
        id: 'opc',
        version: 1,
        methods: ['capabilities.status', 'capabilities.install', 'projects.profile'],
        protocolVersion: 1,
        scopes: {
          'capabilities.status': 'device:read',
          'capabilities.install': 'device:maintain',
          'projects.profile': 'device:read',
        },
      },
    ],
    execution: {
      permissionPolicy: 'default',
      externalSandbox: false,
      interactionEnabled: false,
      interactionTimeoutMs: 60_000,
      maxInteractionsPerTask: 4,
    },
  };
}

async function setup(): Promise<{
  app: TestApp;
  bridge: Awaited<ReturnType<typeof connectFakeBridge>>;
  deviceId: string;
  projectId: string;
}> {
  const app = await start();
  const device = await bindDevice(app.url, { deviceId: newDeviceId('a') });
  const bridge = await connectFakeBridge(app.url, device);
  bridge.send(hello(device.deviceId));
  await waitFor(async () => {
    const response = await fetch(`${app.url}/api/devices`);
    const body = await json<{ devices: Array<{ deviceId: string; online: boolean }> }>(response);
    return body.devices.some((item) => item.deviceId === device.deviceId && item.online);
  });

  const created = await fetch(`${app.url}/api/projects`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      deviceId: device.deviceId,
      cwd: '/tmp/profile-project',
      name: 'profile-project',
    }),
  });
  expect(created.status).toBe(201);
  const project = await json<ProjectView>(created);
  return { app, bridge, deviceId: device.deviceId, projectId: project.id };
}

function pluginResult(
  requestId: string,
  method: string,
  result: unknown,
): Record<string, unknown> {
  return {
    type: 'plugin_result',
    plugin: 'opc',
    pluginVersion: 1,
    pluginMethod: method,
    requestId,
    ok: true,
    result,
  };
}

describe('project capability panel API', () => {
  it('detects a project profile through the opc plugin', async () => {
    const { app, bridge, projectId } = await setup();
    const responsePromise = fetch(`${app.url}/api/projects/${projectId}/profile`);
    const command = await bridge.waitFor('plugin');
    expect(command['pluginMethod']).toBe('projects.profile');
    expect(command['params']).toEqual({ project: '/tmp/profile-project' });
    bridge.send(
      pluginResult(String(command['requestId']), 'projects.profile', {
        project: '/tmp/profile-project',
        profile: 'web-h5-php',
        confidence: 0.9,
        detected: { php: true, frontend: true },
        recommended: {
          profile: 'web-h5-php',
          capabilities: ['hard-constraints', 'lnmp-docker', 'thinkphp-8'],
          optionalCapabilities: ['cronbackup-docker'],
        },
        overrides: null,
        reasons: ['composer.json'],
      }),
    );
    const response = await responsePromise;
    expect(response.status).toBe(200);
    const body = await json<{ profile: { profile: string; recommended: { capabilities: string[] } } }>(response);
    expect(body.profile.profile).toBe('web-h5-php');
    expect(body.profile.recommended.capabilities).toContain('thinkphp-8');
  });

  it('reads project capability status and creates an approval request for install', async () => {
    const { app, bridge, projectId } = await setup();

    const statusPromise = fetch(`${app.url}/api/projects/${projectId}/capabilities`);
    const statusCommand = await bridge.waitFor('plugin');
    expect(statusCommand['pluginMethod']).toBe('capabilities.status');
    bridge.send(
      pluginResult(String(statusCommand['requestId']), 'capabilities.status', {
        ok: true,
        installed: null,
      }),
    );
    const statusResponse = await statusPromise;
    expect(statusResponse.status).toBe(200);
    expect(await json<{ status: { ok: boolean } }>(statusResponse)).toMatchObject({ status: { ok: true } });

    const install = await fetch(`${app.url}/api/projects/${projectId}/capabilities/install`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        profile: 'web-h5-php',
        capabilities: ['hard-constraints', 'lnmp-docker', 'thinkphp-8'],
        locale: 'en',
        targets: 'auto',
      }),
    });
    expect(install.status).toBe(202);
    const body = await json<{ request: { status: string; method: string; params: Record<string, unknown> } }>(install);
    expect(body.request.status).toBe('awaiting_approval');
    expect(body.request.method).toBe('capabilities.install');
    expect(body.request.params).toMatchObject({
      scope: 'project',
      project: '/tmp/profile-project',
      profile: 'web-h5-php',
      capabilities: ['hard-constraints', 'lnmp-docker', 'thinkphp-8'],
      locale: 'en',
    });
  });
});
