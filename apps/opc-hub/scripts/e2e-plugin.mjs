#!/usr/bin/env node
/**
 * e2e-plugin.mjs — 真实 opc_hub ↔ agent-bridge WebSocket 插件端到端测试。
 *
 * 流程：
 * 1. 启动临时 opc_hub（独立 DATA_DIR / 端口 / ADMIN_TOKEN）；
 * 2. 绑定临时设备；
 * 3. 安装并批准本地 @opc/agent-bridge-plugin-opc；
 * 4. 启动真实 agent-bridge connect，等待 hello.plugins 声明 opc；
 * 5. 通过 opc_hub API 执行 capabilities.status / projects.scan / projects.forget dry-run；
 * 6. 用 headless Chromium 打开设备页，点击维护面板的“状态”“扫描项目”。
 *
 * 前置构建：
 *   opc_hub: npm run build
 *   agent-bridge: npm run build
 *   opc-maintenance: npm run build && npm run build -w @opc/agent-bridge-plugin-opc
 *   opc-capabilities: npm run build && npm run manifest
 *
 * 用法：
 *   node scripts/e2e-plugin.mjs [--skip-ui]
 */
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const HUB_DIR = resolve(process.env.OPC_HUB_DIR || process.cwd());
const BRIDGE_DIR = resolve(
  process.env.AGENT_BRIDGE_DIR || join(HUB_DIR, '..', '..', 'packages', 'agent-bridge'),
);
const MAINTENANCE_DIR = resolve(
  process.env.OPC_MAINTENANCE_DIR || join(HUB_DIR, '..', '..', 'packages', 'opc-maintenance'),
);
const CAPABILITIES_DIR = resolve(
  process.env.OPC_CAPABILITIES_DIR || join(HUB_DIR, '..', '..', 'packages', 'opc-capabilities'),
);
const PLUGIN_DIR = join(MAINTENANCE_DIR, 'packages', 'agent-bridge-plugin-opc');
const SKIP_UI = process.argv.includes('--skip-ui');
const ADMIN_TOKEN = `e2e_admin_${randomBytes(12).toString('hex')}`;
const PORT = Number(process.env.OPC_E2E_PORT || 18000 + Math.floor(Math.random() * 1000));
const PLATFORM = `http://127.0.0.1:${PORT}`;
const TIMEOUT_MS = 120_000;

const children = new Set();
const temp = mkdtempSync(join(tmpdir(), 'opc-e2e-plugin-'));

function log(line) {
  console.log(`[e2e] ${line}`);
}

function fail(message) {
  console.error(`❌ ${message}`);
  process.exitCode = 1;
}

function cleanup() {
  for (const child of children) {
    try {
      child.kill('SIGTERM');
    } catch {
      /* ignore */
    }
  }
  if (!process.env.OPC_E2E_KEEP) rmSync(temp, { recursive: true, force: true });
}

process.on('exit', cleanup);

function requireFile(path, label) {
  if (!existsSync(path)) throw new Error(`缺少 ${label}：${path}`);
}

function sleep(ms) {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

async function api(path, init = {}) {
  const headers = new Headers(init.headers);
  headers.set('authorization', `Bearer ${ADMIN_TOKEN}`);
  const response = await fetch(`${PLATFORM}${path}`, { ...init, headers });
  if (!response.ok) {
    throw new Error(`${init.method ?? 'GET'} ${path} → ${response.status} ${await response.text()}`);
  }
  return response.json();
}

function b64(buffer) {
  return buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function bindDevice(deviceId) {
  const verifier = b64(randomBytes(32));
  const challenge = b64(createHash('sha256').update(verifier).digest());
  const redirect = 'http://127.0.0.1:49156/callback';
  const state = randomUUID();
  const authorize = await fetch(`${PLATFORM}/bridge/authorize`, {
    method: 'POST',
    body: new URLSearchParams({
      client_id: 'agent-bridge',
      code_challenge: challenge,
      code_challenge_method: 'S256',
      redirect_uri: redirect,
      state,
      decision: 'approve',
    }),
    redirect: 'manual',
  });
  if (authorize.status !== 302) throw new Error(`authorize 失败：HTTP ${authorize.status}`);
  const code = new URL(authorize.headers.get('location')).searchParams.get('code');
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
      hostname: `opc-e2e-${process.pid}`,
      platform: process.platform,
      cliVersion: 'e2e',
    }),
  });
  return tokens;
}

function writeBridgeConfig(deviceId, deviceToken) {
  const configDir = join(temp, 'agent-bridge');
  const pluginRoot = join(temp, 'plugin-root');
  mkdirSync(join(pluginRoot, 'node_modules', '@opc'), { recursive: true });
  symlinkSync(PLUGIN_DIR, join(pluginRoot, 'node_modules', '@opc', 'agent-bridge-plugin-opc'), 'dir');
  const configPath = join(configDir, 'config.toml');
  mkdirSync(configDir, { recursive: true });
  writeFileSync(
    configPath,
    [
      `platformUrl = ${JSON.stringify(PLATFORM)}`,
      `deviceId = ${JSON.stringify(deviceId)}`,
      `deviceToken = ${JSON.stringify(deviceToken)}`,
      '',
      '[plugins.opc]',
      'enabled = true',
      'package = "@opc/agent-bridge-plugin-opc"',
      'version = "0.1.0"',
      'protocol_version = 1',
      `plugin_dir = ${JSON.stringify(pluginRoot)}`,
      '',
      '[plugins.opc.options]',
      `maintainer_dir = ${JSON.stringify(MAINTENANCE_DIR)}`,
      `pack_dir = ${JSON.stringify(CAPABILITIES_DIR)}`,
      'allow_apply_forget = false',
      '',
    ].join('\n'),
  );
  return { configPath, pluginRoot };
}

async function waitForOnline(deviceId) {
  const deadline = Date.now() + TIMEOUT_MS;
  let last = null;
  while (Date.now() < deadline) {
    try {
      const body = await api('/api/devices');
      const device = body.devices.find((item) => item.deviceId === deviceId);
      last = device ?? null;
      const plugin = device?.plugins?.find((item) => item.id === 'opc');
      if (device?.online && plugin?.methods?.includes('capabilities.status')) {
        return plugin;
      }
    } catch {
      /* hub may still be starting */
    }
    await sleep(500);
  }
  throw new Error(
    `设备未在超时内上线或未声明 opc 插件；last=${JSON.stringify(last)}`,
  );
}

async function waitForMaintenance(id) {
  const deadline = Date.now() + TIMEOUT_MS;
  while (Date.now() < deadline) {
    const body = await api(`/api/maintenance/${id}`);
    if (body.request.status !== 'pending' && body.request.status !== 'awaiting_approval') {
      return body.request;
    }
    await sleep(300);
  }
  throw new Error(`维护请求超时：${id}`);
}

async function runMaintenance(deviceId, method, params) {
  const body = await api(`/api/devices/${deviceId}/maintenance`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ method, params, purpose: 'e2e-plugin' }),
  });
  if (body.request.status === 'awaiting_approval') {
    await api(`/api/maintenance/${body.request.id}/approve`, { method: 'POST', body: '{}' });
  }
  const request = await waitForMaintenance(body.request.id);
  if (request.status !== 'success') {
    throw new Error(`${method} 失败：${request.errorCode} ${request.errorMessage ?? ''}`);
  }
  log(`${method} ✅`);
  return request;
}

function chromiumPath() {
  if (process.env.PLAYWRIGHT_CHROMIUM) return process.env.PLAYWRIGHT_CHROMIUM;
  const cache = join(homedir(), '.cache', 'ms-playwright');
  const candidates = readdirSync(cache)
    .filter((name) => /^chromium-\d+$/.test(name))
    .sort()
    .reverse();
  for (const name of candidates) {
    for (const rel of ['chrome-linux64/chrome', 'chrome-linux/chrome']) {
      const path = join(cache, name, rel);
      if (existsSync(path)) return path;
    }
  }
  throw new Error('找不到可用的 Chromium；设置 PLAYWRIGHT_CHROMIUM');
}

const CHROME_LIBS = ['libnspr4.so', 'libnss3.so', 'libnssutil3.so', 'libsmime3.so', 'libasound.so.2'];

function chromeLibDir() {
  const cache = resolve(
    process.env.OPC_CHROME_LIBS_DIR || join(homedir(), '.cache', 'opc-hub', 'chromium-libs'),
  );
  return join(cache, 'root', 'usr', 'lib', 'x86_64-linux-gnu');
}

function ensureChromiumLibs() {
  if (process.platform !== 'linux') return undefined;
  const dir = chromeLibDir();
  const ready = () => CHROME_LIBS.every((name) => existsSync(join(dir, name)));
  if (ready()) return dir;
  if (process.env.OPC_E2E_SKIP_LIBS === '1') {
    throw new Error(`缺少 Chromium 运行库（${dir}），已设置 OPC_E2E_SKIP_LIBS=1`);
  }
  log('准备 Chromium 运行库（无需 sudo）');
  execFileSync('bash', [join(HUB_DIR, 'scripts', 'setup-chromium-libs.sh')], {
    stdio: 'inherit',
    env: { ...process.env, OPC_CHROME_LIBS_DIR: resolve(dir, '..', '..', '..', '..') },
  });
  if (!ready()) throw new Error(`Chromium 运行库准备失败：${dir}`);
  return dir;
}

async function runUi(deviceId) {
  const libDir = ensureChromiumLibs();
  if (libDir) {
    process.env.LD_LIBRARY_PATH = [libDir, process.env.LD_LIBRARY_PATH]
      .filter(Boolean)
      .join(':');
  }
  const { chromium } = await import('playwright-core');
  let browser;
  try {
    browser = await chromium.launch({
      headless: true,
      executablePath: chromiumPath(),
      args: ['--no-sandbox'],
    });
  } catch (error) {
    throw new Error(
      `headless Chromium 启动失败：${error.message}；` +
        '请安装系统依赖（npx playwright install-deps chromium）或设置 PLAYWRIGHT_CHROMIUM',
    );
  }
  try {
    const page = await browser.newPage();
    await page.goto(
      `${PLATFORM}/?token=${encodeURIComponent(ADMIN_TOKEN)}#/device/${encodeURIComponent(deviceId)}`,
      { waitUntil: 'domcontentloaded' },
    );
    await page.getByText('设备维护', { exact: true }).waitFor({ timeout: 30_000 });
    await page.getByRole('button', { name: '状态', exact: true }).click();
    await page.getByText('capabilities.status').waitFor({ timeout: 30_000 });
    await page.getByRole('button', { name: '扫描项目', exact: true }).click();
    await page.getByText('projects.scan').waitFor({ timeout: 30_000 });
    await page.getByRole('button', { name: '刷新', exact: true }).click();
    await page.getByText('success').first().waitFor({ timeout: 30_000 });
    log('headless UI ✅ 设备维护面板提交并可刷新结果');
  } finally {
    await browser.close();
  }
}

async function main() {
  requireFile(join(HUB_DIR, 'dist', 'main.js'), 'opc_hub build');
  requireFile(join(BRIDGE_DIR, 'dist', 'cli.js'), 'agent-bridge build');
  requireFile(join(MAINTENANCE_DIR, 'dist', 'cli', 'opc-maintain.js'), 'opc-maintenance build');
  requireFile(join(PLUGIN_DIR, 'dist', 'plugin.js'), 'opc plugin build');
  requireFile(join(CAPABILITIES_DIR, 'manifest.json'), 'opc-capabilities manifest');
  requireFile(join(CAPABILITIES_DIR, 'dist', 'cli', 'project-scan.js'), 'opc-capabilities build');

  const hub = spawn(process.execPath, [join(HUB_DIR, 'dist', 'main.js')], {
    cwd: HUB_DIR,
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: String(PORT),
      PUBLIC_URL: PLATFORM,
      DATA_DIR: join(temp, 'hub-data'),
      ADMIN_TOKEN,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.add(hub);
  hub.stdout.on('data', (chunk) => process.env.OPC_E2E_VERBOSE && process.stdout.write(`  [hub] ${chunk}`));
  hub.stderr.on('data', (chunk) => process.env.OPC_E2E_VERBOSE && process.stderr.write(`  [hub] ${chunk}`));

  const deadline = Date.now() + TIMEOUT_MS;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${PLATFORM}/api/health`);
      if (response.ok) break;
    } catch {
      /* retry */
    }
    await sleep(300);
  }
  log(`opc_hub 已启动 ${PLATFORM}`);

  const deviceId = `bd_${randomBytes(16).toString('hex')}`;
  const tokens = await bindDevice(deviceId);
  log(`已绑定临时设备 ${deviceId}`);

  const { configPath } = writeBridgeConfig(deviceId, tokens.device_token);
  execFileSync(
    process.execPath,
    [join(BRIDGE_DIR, 'dist', 'cli.js'), 'plugins', 'approve', 'opc', '--yes'],
    {
      cwd: BRIDGE_DIR,
      env: { ...process.env, AGENT_BRIDGE_CONFIG: configPath },
      stdio: 'pipe',
      encoding: 'utf8',
    },
  );
  log('插件已显式批准（版本 + 入口 sha256）');

  const bridge = spawn(
    process.execPath,
    [
      join(BRIDGE_DIR, 'dist', 'cli.js'),
      'connect',
      PLATFORM,
      `--token=${tokens.device_token}`,
      `--device-id=${deviceId}`,
    ],
    {
      cwd: BRIDGE_DIR,
      env: { ...process.env, AGENT_BRIDGE_CONFIG: configPath },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  children.add(bridge);
  bridge.stdout.on('data', (chunk) => process.env.OPC_E2E_VERBOSE && process.stdout.write(`  [bridge] ${chunk}`));
  bridge.stderr.on('data', (chunk) => process.env.OPC_E2E_VERBOSE && process.stderr.write(`  [bridge] ${chunk}`));
  bridge.on('error', (error) => log(`bridge 启动错误：${error.message}`));
  bridge.on('exit', (code, signal) => log(`bridge 退出 code=${code} signal=${signal}`));

  const plugin = await waitForOnline(deviceId);
  log(`设备上线，opc 插件方法 ${plugin.methods.length} 个`);

  await runMaintenance(deviceId, 'capabilities.status', { scope: 'global' });
  await runMaintenance(deviceId, 'projects.scan', { maxProjects: 2 });
  const target = join(temp, 'forget-target');
  mkdirSync(target, { recursive: true });
  const forget = await runMaintenance(deviceId, 'projects.forget', {
    paths: [target],
    apply: false,
  });
  if (forget.result?.apply !== false) throw new Error('forget 应保持 dry-run');

  if (!SKIP_UI) await runUi(deviceId);

  log('PASS 真实 WebSocket 插件端到端');
}

main()
  .catch((error) => fail(error.message))
  .finally(() => {
    setTimeout(() => process.exit(process.exitCode ?? 0), 500);
  });
