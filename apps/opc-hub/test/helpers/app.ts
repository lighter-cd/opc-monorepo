import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import type { Config } from '../../src/config.js';
import { PROJECT_ROOT } from '../../src/config.js';
import { BindingService } from '../../src/services/binding.js';
import { CapabilityService } from '../../src/services/capabilities.js';
import { DeviceService } from '../../src/services/devices.js';
import { Hub } from '../../src/services/hub.js';
import { IngestService } from '../../src/services/ingest.js';
import { MaintenanceService } from '../../src/services/maintenance.js';
import { ProjectService } from '../../src/services/projects.js';
import { TaskService } from '../../src/services/tasks.js';
import { Store } from '../../src/store/database.js';
import { WsGateway } from '../../src/ws/gateway.js';
import { createHttpServer } from '../../src/http/server.js';

export function makeConfig(overrides: Partial<Config> = {}): Config {
  const dir = mkdtempSync(join(tmpdir(), 'opc-hub-test-'));
  return {
    host: '127.0.0.1',
    port: 0,
    publicUrl: 'http://127.0.0.1',
    dataDir: dir,
    dbPath: join(dir, 'test.db'),
    publicDir: resolve(PROJECT_ROOT, 'public'),
    adminToken: null,
    offlineAfterMs: 45_000,
    offlineKillMs: 120_000,
    taskSilentLostMs: 600_000,
    maxEventsPerTask: 2_000,
    // 测试默认关闭自动扫描；需要验证时显式 override 为 true。
    autoScanOnConnect: false,
    capabilityRepoUrl: 'https://example.invalid/opc-capabilities.git',
    capabilityRef: 'v0.1.0',
    capabilityCommit: 'a'.repeat(40),
    version: 'test',
    ...overrides,
  };
}

export interface TestApp {
  url: string;
  config: Config;
  store: Store;
  binding: BindingService;
  gateway: WsGateway;
  close: () => Promise<void>;
}

export async function startTestApp(overrides: Partial<Config> = {}): Promise<TestApp> {
  const config = makeConfig(overrides);
  const store = new Store(config.dbPath);
  const hub = new Hub();
  const devices = new DeviceService(store, hub, config);
  const tasks = new TaskService(store, devices, hub, config);
  const capabilities = new CapabilityService(store);
  const projects = new ProjectService(store, devices);
  const maintenance = new MaintenanceService(
    store,
    devices,
    projects,
    hub,
    config.autoScanOnConnect,
  );
  const ingest = new IngestService(store, devices, tasks, hub);
  const binding = new BindingService(store, config);
  const gateway = new WsGateway(config, store, devices, tasks, ingest, maintenance, hub);
  const server = createHttpServer({
    config,
    store,
    binding,
    devices,
    tasks,
    hub,
    gateway,
    startedAt: Date.now(),
    capabilities,
    projects,
    maintenance,
  });
  gateway.attach(server);
  await new Promise<void>((resolvePromise, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolvePromise());
  });
  const address = server.address() as AddressInfo;
  const url = `http://127.0.0.1:${address.port}`;
  config.publicUrl = url;

  return {
    url,
    config,
    store,
    binding,
    gateway,
    close: async () => {
      gateway.closeAll();
      await new Promise<void>((resolvePromise) => {
        server.close(() => resolvePromise());
        server.closeAllConnections();
      });
      store.close();
      rmSync(config.dataDir, { recursive: true, force: true });
    },
  };
}

export interface BoundDevice {
  deviceId: string;
  deviceToken: string;
  refreshToken: string;
}

function base64url(buffer: Buffer): string {
  return buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function newDeviceId(seed = 'a'): string {
  return `bd_${seed.repeat(32).slice(0, 32)}`;
}

export async function bindDevice(
  url: string,
  options: { deviceId?: string; hostname?: string; platform?: string; cliVersion?: string } = {},
): Promise<BoundDevice> {
  const deviceId = options.deviceId ?? newDeviceId();
  const verifier = base64url(randomBytes(32));
  const challenge = base64url(createHash('sha256').update(verifier).digest());
  const redirect = 'http://127.0.0.1:49152/callback';
  const state = randomUUID();

  const authorize = await fetch(
    `${url}/bridge/authorize?client_id=agent-bridge&code_challenge=${challenge}&code_challenge_method=S256&redirect_uri=${encodeURIComponent(redirect)}&state=${state}`,
  );
  if (authorize.status !== 200) throw new Error(`authorize page ${authorize.status}`);

  const form = new URLSearchParams({
    client_id: 'agent-bridge',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    redirect_uri: redirect,
    state,
    decision: 'approve',
  });
  const confirm = await fetch(`${url}/bridge/authorize`, {
    method: 'POST',
    body: form,
    redirect: 'manual',
  });
  if (confirm.status !== 302) throw new Error(`authorize confirm ${confirm.status}`);
  const location = confirm.headers.get('location');
  if (!location) throw new Error('missing redirect');
  const code = new URL(location).searchParams.get('code');
  if (!code) throw new Error('missing code');

  const tokenResponse = await fetch(`${url}/api/bridge/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      code,
      codeVerifier: verifier,
      redirectUri: redirect,
      clientId: 'agent-bridge',
      deviceId,
      hostname: options.hostname ?? 'test-host',
      platform: options.platform ?? 'linux',
      cliVersion: options.cliVersion ?? '1.0.0-test',
    }),
  });
  if (tokenResponse.status !== 200) {
    throw new Error(`token ${tokenResponse.status}: ${await tokenResponse.text()}`);
  }
  const body = (await tokenResponse.json()) as {
    device_token: string;
    device_id: string;
    refresh_token: string;
  };
  return {
    deviceId: body.device_id,
    deviceToken: body.device_token,
    refreshToken: body.refresh_token,
  };
}

export interface Waitable {
  waitFor: (type: string, timeoutMs?: number) => Promise<Record<string, unknown>>;
  send: (message: Record<string, unknown>) => void;
  ping: () => void;
  sent: Array<Record<string, unknown>>;
  closed: Promise<{ code: number; reason: string }>;
  close: () => void;
}

export async function connectFakeBridge(
  url: string,
  device: BoundDevice,
  token = device.deviceToken,
): Promise<Waitable> {
  const wsUrl = url.replace('http', 'ws') + `/api/bridge/ws?deviceId=${encodeURIComponent(device.deviceId)}`;
  const ws = new WebSocket(wsUrl, { headers: { authorization: `Bearer ${token}` } });
  const sent: Array<Record<string, unknown>> = [];
  const queue: Array<Record<string, unknown>> = [];
  const waiters: Array<{
    type: string;
    resolve: (value: Record<string, unknown>) => void;
    reject: (error: Error) => void;
    timer: NodeJS.Timeout;
  }> = [];

  ws.on('message', (data) => {
    const message = JSON.parse(String(data)) as Record<string, unknown>;
    sent.push(message);
    const index = waiters.findIndex((waiter) => waiter.type === message['type']);
    if (index >= 0) {
      const [waiter] = waiters.splice(index, 1);
      if (waiter) {
        clearTimeout(waiter.timer);
        waiter.resolve(message);
      }
    } else {
      queue.push(message);
    }
  });

  const closed = new Promise<{ code: number; reason: string }>((resolvePromise) => {
    ws.on('close', (code, reason) => resolvePromise({ code, reason: reason.toString() }));
  });

  await new Promise<void>((resolvePromise, reject) => {
    ws.once('open', () => resolvePromise());
    ws.once('error', reject);
  });

  return {
    sent,
    closed,
    send: (message) => {
      ws.send(JSON.stringify(message));
    },
    ping: () => {
      ws.ping();
    },
    waitFor: (type, timeoutMs = 5_000) =>
      new Promise<Record<string, unknown>>((resolvePromise, reject) => {
        const existing = queue.findIndex((message) => message['type'] === type);
        if (existing >= 0) {
          const [message] = queue.splice(existing, 1);
          resolvePromise(message as Record<string, unknown>);
          return;
        }
        const timer = setTimeout(() => {
          reject(new Error(`timeout waiting for ${type}`));
        }, timeoutMs);
        waiters.push({ type, resolve: resolvePromise, reject, timer });
      }),
    close: () => ws.close(),
  };
}

export async function waitFor(
  predicate: () => Promise<boolean> | boolean,
  timeoutMs = 5_000,
  intervalMs = 30,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((resolvePromise) => setTimeout(resolvePromise, intervalMs));
  }
  throw new Error('waitFor timeout');
}

export async function json<T>(response: Response): Promise<T> {
  return (await response.json()) as T;
}
