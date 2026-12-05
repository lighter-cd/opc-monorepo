import { afterEach, describe, expect, it } from 'vitest';
import { startTestApp, type TestApp } from './helpers/app.js';

const apps: TestApp[] = [];

afterEach(async () => {
  while (apps.length > 0) {
    const app = apps.pop();
    if (app) await app.close();
  }
});

describe('admin token protection', () => {
  it('keeps health public and protects dashboard APIs', async () => {
    const app = await startTestApp({ adminToken: 'secret-token' });
    apps.push(app);

    expect((await fetch(`${app.url}/api/health`)).status).toBe(200);

    const denied = await fetch(`${app.url}/api/overview`);
    expect(denied.status).toBe(401);
    expect(((await denied.json()) as { code: string }).code).toBe('unauthorized');

    const bearer = await fetch(`${app.url}/api/overview`, {
      headers: { authorization: 'Bearer secret-token' },
    });
    expect(bearer.status).toBe(200);

    const query = await fetch(`${app.url}/api/devices?token=secret-token`);
    expect(query.status).toBe(200);

    const metrics = await fetch(`${app.url}/metrics`, {
      headers: { authorization: 'Bearer secret-token' },
    });
    expect(metrics.status).toBe(200);
    expect(await metrics.text()).toContain('opc_devices_online');

    // 绑定端点不受管理令牌影响：bridge 无法携带它。
    const authorize = await fetch(
      `${app.url}/bridge/authorize?client_id=agent-bridge&code_challenge=${'a'.repeat(43)}&code_challenge_method=S256&redirect_uri=${encodeURIComponent('http://127.0.0.1:49152/callback')}&state=x`,
    );
    expect(authorize.status).toBe(200);
    expect(authorize.headers.get('content-security-policy') ?? '').toContain(
      'http://127.0.0.1:*',
    );
  });
});
