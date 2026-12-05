#!/usr/bin/env node
/**
 * smoke-bridge.mjs — 把真实 agent-bridge 拉到本平台，跑一次 --version 任务。
 *
 * 用法：
 *   OPC_URL=http://127.0.0.1:8788 node scripts/smoke-bridge.mjs [agent-bridge 目录]
 *
 * 要求：平台已启动；agent-bridge 已构建（dist/cli.js）；本机至少有一个 ready 的 Agent。
 * 退出码：0 = 设备上线 + 任务成功；1 = 任一步失败。
 */
import { spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const PLATFORM = (process.env.OPC_URL || 'http://127.0.0.1:8788').replace(/\/+$/, '');
const BRIDGE_DIR = resolve(process.argv[2] || process.env.AGENT_BRIDGE_DIR || '../../packages/agent-bridge');
const TIMEOUT_MS = 120_000;

const b64 = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const children = new Set();

process.on('exit', () => {
  for (const child of children) {
    try {
      child.kill('SIGTERM');
    } catch {
      /* ignore */
    }
  }
});

function fail(message) {
  console.error(`❌ ${message}`);
  process.exitCode = 1;
}

async function api(path, init) {
  const response = await fetch(`${PLATFORM}${path}`, init);
  if (!response.ok) {
    throw new Error(`${init?.method ?? 'GET'} ${path} → ${response.status} ${await response.text()}`);
  }
  return response.json();
}

async function bind(deviceId) {
  const verifier = b64(randomBytes(32));
  const challenge = b64(createHash('sha256').update(verifier).digest());
  const redirect = 'http://127.0.0.1:49155/callback';
  const state = randomUUID();
  const form = new URLSearchParams({
    client_id: 'agent-bridge',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    redirect_uri: redirect,
    state,
    decision: 'approve',
  });
  const response = await fetch(`${PLATFORM}/bridge/authorize`, {
    method: 'POST',
    body: form,
    redirect: 'manual',
  });
  if (response.status !== 302) throw new Error(`authorize 失败：HTTP ${response.status}`);
  const code = new URL(response.headers.get('location')).searchParams.get('code');
  if (!code) throw new Error('授权回调缺少 code');
  const tokens = await api('/api/bridge/token', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      code,
      codeVerifier: verifier,
      redirectUri: redirect,
      clientId: 'agent-bridge',
      deviceId,
      hostname: `opc-smoke-${process.pid}`,
      platform: process.platform,
      cliVersion: 'smoke',
    }),
  });
  return tokens;
}

async function main() {
  if (!existsSync(join(BRIDGE_DIR, 'dist', 'cli.js'))) {
    throw new Error(`${BRIDGE_DIR}/dist/cli.js 不存在；请先在 agent-bridge 执行 npm run build`);
  }
  await api('/api/health');

  const deviceId = `bd_${randomBytes(16).toString('hex')}`;
  const tokens = await bind(deviceId);
  console.log(`✅ 已绑定临时设备 ${deviceId}`);

  const configDir = mkdtempSync(join(tmpdir(), 'opc-hub-smoke-'));
  const child = spawn(
    process.execPath,
    [
      'dist/cli.js',
      'connect',
      PLATFORM,
      `--token=${tokens.device_token}`,
      `--device-id=${deviceId}`,
    ],
    {
      cwd: BRIDGE_DIR,
      env: { ...process.env, AGENT_BRIDGE_CONFIG: join(configDir, 'config.toml') },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  child.stdout.on('data', (chunk) => process.stdout.write(String(chunk).replace(/^/gm, '  [bridge] ')));
  child.stderr.on('data', (chunk) => process.stderr.write(String(chunk).replace(/^/gm, '  [bridge] ')));
  children.add(child);

  const deadline = Date.now() + TIMEOUT_MS;
  let online = false;
  let agents = [];
  while (Date.now() < deadline) {
    try {
      const body = await api('/api/devices');
      const device = body.devices.find((item) => item.deviceId === deviceId);
      if (device?.online) {
        online = true;
        agents = device.agents ?? [];
        if (agents.length > 0) break;
      }
    } catch {
      /* 平台可能刚启动 */
    }
    await sleep(1000);
  }
  if (!online) throw new Error('设备未在超时内上线');
  console.log(`✅ 设备上线，探测到 ${agents.length} 个 Agent`);

  const preferred = process.env.OPC_SMOKE_AGENT;
  const agent =
    (preferred && agents.find((item) => item.kind === preferred && item.status === 'ready')) ||
    agents.find((item) => item.status === 'ready');
  if (!agent) throw new Error('设备上没有 ready 的 Agent，无法执行冒烟任务');

  const task = await api('/api/tasks', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      deviceId,
      agentType: agent.kind,
      cwd: BRIDGE_DIR,
      args: ['--version'],
      timeoutMs: 60_000,
      requestedBy: 'svc:opc-hub-smoke',
      purpose: 'smoke',
    }),
  });
  console.log(`✅ 已下发任务 ${task.taskId}（${agent.kind} --version）`);

  let detail = null;
  while (Date.now() < deadline) {
    detail = await api(`/api/tasks/${task.taskId}`);
    if (detail.task.status !== 'running') break;
    await sleep(1000);
  }
  if (!detail) throw new Error('取不到任务详情');
  const logs = detail.events
    .filter((event) => event.type === 'task_log')
    .map((event) => event.payload?.data ?? '')
    .join('')
    .trim();
  if (detail.task.status !== 'success') {
    throw new Error(
      `任务未成功：status=${detail.task.status} error=${detail.task.error ?? '-'} code=${detail.task.errorCode ?? '-'}`,
    );
  }
  console.log(`✅ 任务成功（exitCode=${detail.task.exitCode}）`);
  if (logs) console.log(`   输出：${logs.split('\n').slice(0, 3).join(' / ')}`);

  child.kill('SIGTERM');
  await sleep(500);
  console.log('✅ 冒烟通过');
  rmSync(configDir, { recursive: true, force: true });
}

main()
  .catch((error) => fail(error.message))
  .finally(() => {
    setTimeout(() => process.exit(process.exitCode ?? 0), 300);
  });
