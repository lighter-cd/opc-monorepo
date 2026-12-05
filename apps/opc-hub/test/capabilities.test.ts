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

async function setup(): Promise<{ app: TestApp; deviceId: string }> {
  const app = await startTestApp();
  apps.push(app);
  const device = await bindDevice(app.url, { deviceId: newDeviceId('9'), hostname: 'cap-host' });
  const bridge = await connectFakeBridge(app.url, device);
  bridge.send({
    type: 'hello',
    protocolVersion: 1,
    deviceId: device.deviceId,
    cliVersion: '1.0.0',
    platform: 'linux',
    hostname: 'cap-host',
    capabilities: ['capacity'],
    capacity: { maxTasks: 2, maxQueued: 1 },
  });
  await waitFor(async () => {
    const response = await fetch(`${app.url}/api/devices`);
    const body = await json<{ devices: Array<{ deviceId: string; online: boolean }> }>(response);
    return body.devices.some((item) => item.deviceId === device.deviceId && item.online);
  });
  return { app, deviceId: device.deviceId };
}

describe('retired prompt maintenance paths', () => {
  it('no longer exposes deploy, rollback or discover endpoints', async () => {
    const { app, deviceId } = await setup();
    for (const [path, body] of [
      [`/api/devices/${deviceId}/capabilities/deploy`, { agentType: 'codex', cwd: '/tmp' }],
      [`/api/devices/${deviceId}/capabilities/rollback`, { agentType: 'codex', cwd: '/tmp', to: 'dev' }],
      [`/api/devices/${deviceId}/projects/discover`, { agentType: 'codex', cwd: '/tmp' }],
    ] as const) {
      const response = await fetch(`${app.url}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      expect(response.status).toBe(404);
    }
  });

  it('keeps read-only capability status without bootstrap or deploy key', async () => {
    const { app, deviceId } = await setup();
    const status = await fetch(`${app.url}/api/devices/${deviceId}/capabilities`);
    expect(status.status).toBe(200);
    const body = await json<{ capability: { status: string }; bootstrap?: unknown }>(status);
    expect(body.capability.status).toBe('missing');
    expect(body.bootstrap).toBeUndefined();

    const config = await json<{
      capability: { ref: string; deployKey?: string };
      bootstrap?: unknown;
    }>(await fetch(`${app.url}/api/config`));
    expect(config.capability.ref).toBeTruthy();
    expect(config.capability.deployKey).toBeUndefined();
    expect(config.bootstrap).toBeUndefined();
  });
});
