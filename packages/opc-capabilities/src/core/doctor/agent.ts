import { readFile, readdir, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { detectProjectProfile } from '../profile/detect.js';

export type DoctorStatus = 'ok' | 'warn' | 'error' | 'info';

export interface AgentDoctorCheck {
  id: string;
  status: DoctorStatus;
  message: string;
}

export interface AgentDoctorReport {
  project: string;
  profile: string | null;
  checks: AgentDoctorCheck[];
  summary: Record<DoctorStatus, number>;
}

const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs']);
const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  'build',
  'coverage',
  '.git',
  '.next',
  '.nuxt',
  '.output',
  'test',
  'tests',
  '__tests__',
]);

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

async function readText(path: string, maxBytes = 512 * 1024): Promise<string | null> {
  try {
    const info = await stat(path);
    if (!info.isFile() || info.size > maxBytes) return null;
    return await readFile(path, 'utf8');
  } catch {
    return null;
  }
}

async function readJson(path: string): Promise<Record<string, unknown> | null> {
  const text = await readText(path);
  if (!text) return null;
  try {
    const value = JSON.parse(text) as unknown;
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function dependencies(manifest: Record<string, unknown> | null): Map<string, string> {
  const result = new Map<string, string>();
  if (!manifest) return result;
  for (const key of ['dependencies', 'devDependencies']) {
    const value = manifest[key];
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    for (const [name, version] of Object.entries(value as Record<string, unknown>)) {
      result.set(name, typeof version === 'string' ? version : 'unknown');
    }
  }
  return result;
}

async function firstExisting(project: string, files: string[]): Promise<string | null> {
  for (const file of files) {
    if (await exists(join(project, file))) return file;
  }
  return null;
}

async function listSourceFiles(project: string, maxFiles = 200): Promise<string[]> {
  const files: string[] = [];
  const roots = ['src', 'server', 'app', 'apps', 'packages'];
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (files.length >= maxFiles || depth > 4) return;
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (files.length >= maxFiles) return;
      if (entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full, depth + 1);
      } else if (entry.isFile()) {
        const dot = entry.name.lastIndexOf('.');
        if (dot >= 0 && SOURCE_EXTENSIONS.has(entry.name.slice(dot))) files.push(full);
      }
    }
  };
  for (const root of roots) {
    const dir = join(project, root);
    if (await isDirectory(dir)) await walk(dir, 0);
    if (files.length >= maxFiles) break;
  }
  return files;
}

async function scanFor(project: string, needles: string[]): Promise<{ file: string; needle: string } | null> {
  for (const file of await listSourceFiles(project)) {
    const text = await readText(file, 256 * 1024);
    if (!text) continue;
    for (const needle of needles) {
      if (text.includes(needle)) return { file, needle };
    }
  }
  return null;
}

function check(
  checks: AgentDoctorCheck[],
  id: string,
  status: DoctorStatus,
  message: string,
): void {
  checks.push({ id, status, message });
}

export async function doctorAgent(projectInput: string): Promise<AgentDoctorReport> {
  const project = resolve(projectInput);
  if (!(await exists(project))) throw new Error(`项目不存在：${project}`);
  const profile = await detectProjectProfile(project);
  const packageJson = await readJson(join(project, 'package.json'));
  const deps = dependencies(packageJson);
  const checks: AgentDoctorCheck[] = [];

  const isNodeAgent = profile.profile === 'node-ts-agent-web';
  check(
    checks,
    'project-kind',
    isNodeAgent ? 'ok' : 'warn',
    isNodeAgent
      ? '识别为 Node/TypeScript Agent 应用'
      : `当前 profile=${profile.profile ?? 'unknown'}；本 doctor 面向 node-ts-agent-web`,
  );

  const tsconfig = await readText(join(project, 'tsconfig.json'));
  if (!tsconfig) {
    check(checks, 'typescript', 'error', '缺少 tsconfig.json');
  } else {
    const strict = /"strict"\s*:\s*true/.test(tsconfig);
    check(
      checks,
      'typescript-strict',
      strict ? 'ok' : 'error',
      strict ? 'TypeScript strict 已开启' : 'tsconfig.json 未开启 strict',
    );
    const moduleMatch = /"module"\s*:\s*"([^"]+)"/.exec(tsconfig);
    const moduleValue = moduleMatch?.[1] ?? '未设置';
    check(
      checks,
      'typescript-module',
      /^(NodeNext|Node16|Bundler|ESNext)$/.test(moduleValue) ? 'ok' : 'warn',
      `tsconfig module=${moduleValue}`,
    );
  }

  const lockfile = await firstExisting(project, [
    'pnpm-lock.yaml',
    'package-lock.json',
    'yarn.lock',
    'bun.lockb',
    'bun.lock',
  ]);
  check(
    checks,
    'lockfile',
    lockfile ? 'ok' : 'warn',
    lockfile ? `检测到 ${lockfile}` : '未检测到 lockfile；发布前应锁定依赖',
  );

  const engines = packageJson?.['engines'];
  const nodeEngine =
    engines && typeof engines === 'object' && !Array.isArray(engines)
      ? (engines as Record<string, unknown>)['node']
      : undefined;
  check(
    checks,
    'node-engine',
    typeof nodeEngine === 'string' ? 'ok' : 'info',
    typeof nodeEngine === 'string' ? `engines.node=${nodeEngine}` : '未声明 engines.node（建议 >=24）',
  );

  const sdkVersion = deps.get('@anthropic-ai/claude-agent-sdk');
  if (sdkVersion) {
    check(checks, 'claude-agent-sdk', 'ok', `@anthropic-ai/claude-agent-sdk ${sdkVersion}`);
  } else {
    check(
      checks,
      'claude-agent-sdk',
      'warn',
      '未检测到 @anthropic-ai/claude-agent-sdk；确认 Agent 运行时选型',
    );
  }

  if (profile.detected.mcpSdk === 'v2') {
    check(checks, 'mcp-sdk', 'ok', '使用 MCP TypeScript SDK v2（@modelcontextprotocol/server/client）');
  } else if (profile.detected.mcpSdk === 'v1') {
    check(
      checks,
      'mcp-sdk',
      'info',
      '使用 MCP TypeScript SDK v1；新项目建议迁移到 v2',
    );
  } else if (profile.detected.mcpSdk === 'other') {
    check(checks, 'mcp-sdk', 'info', '检测到 MCP 相关包，但版本线无法确定');
  } else {
    check(checks, 'mcp-sdk', 'info', '未检测到 MCP SDK；如无 MCP 需求可忽略');
  }

  const serverEntry = await firstExisting(project, [
    'src/server.ts',
    'src/server.js',
    'src/index.ts',
    'src/index.js',
    'src/app.ts',
  ]);
  check(
    checks,
    'server-entry',
    serverEntry ? 'ok' : 'warn',
    serverEntry ? `检测到服务端入口 ${serverEntry}` : '未检测到 src/server 或 src/index 入口',
  );

  const webFramework = profile.detected.webFramework;
  check(
    checks,
    'web-framework',
    webFramework ? 'ok' : 'info',
    webFramework ? `检测到 Web 框架 ${webFramework}` : '未检测到 Web 框架；纯 API/Agent 服务可忽略',
  );

  const scripts =
    packageJson?.['scripts'] && typeof packageJson['scripts'] === 'object' && !Array.isArray(packageJson['scripts'])
      ? (packageJson['scripts'] as Record<string, unknown>)
      : {};
  const missingScripts = ['typecheck', 'test', 'build'].filter(
    (name) => typeof scripts[name] !== 'string',
  );
  check(
    checks,
    'scripts',
    missingScripts.length === 0 ? 'ok' : 'warn',
    missingScripts.length === 0
      ? 'typecheck/test/build scripts 齐全'
      : `缺少 scripts：${missingScripts.join(', ')}`,
  );

  const envExample = await readText(join(project, '.env.example'), 256 * 1024);
  check(
    checks,
    'env-example',
    envExample ? 'ok' : 'warn',
    envExample ? '检测到 .env.example' : '未检测到 .env.example；应给出无密钥的配置模板',
  );
  if (envExample) {
    const leaked = envExample
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#'))
      .find((line) => {
        const [key = ''] = line.split('=');
        return (
          /^(VITE_|NEXT_PUBLIC_|PUBLIC_|REACT_APP_|NUXT_PUBLIC_)/.test(key) &&
          /(ANTHROPIC|OPENAI|API_KEY|SECRET|TOKEN)/i.test(key)
        );
      });
    check(
      checks,
      'frontend-secret-prefix',
      leaked ? 'error' : 'ok',
      leaked
        ? `.env.example 中出现浏览器可见的敏感变量：${leaked.split('=')[0]}`
        : '.env.example 未发现浏览器可见的模型/密钥变量',
    );
  }

  const gitignore = await readText(join(project, '.gitignore'), 128 * 1024);
  const envFileExists = await exists(join(project, '.env'));
  const envIgnored = Boolean(gitignore && /(^|\n)\s*\.env(\*|\s|\/|$)/m.test(gitignore));
  check(
    checks,
    'env-ignored',
    envIgnored ? 'ok' : envFileExists ? 'error' : 'warn',
    envIgnored
      ? '.gitignore 已忽略 .env'
      : envFileExists
        ? '项目存在 .env，但 .gitignore 未忽略'
        : '.gitignore 未显式忽略 .env',
  );

  const bypass = await scanFor(project, ['bypassPermissions']);
  check(
    checks,
    'bypass-permissions',
    bypass ? 'error' : 'ok',
    bypass
      ? `源码中出现 bypassPermissions：${bypass.file}`
      : '未在源码中发现 bypassPermissions',
  );
  const dangerousSkip = await scanFor(project, ['allowDangerouslySkipPermissions']);
  if (dangerousSkip) {
    check(
      checks,
      'dangerously-skip-permissions',
      'warn',
      `源码中出现 allowDangerouslySkipPermissions：${dangerousSkip.file}；确认仅用于受控环境`,
    );
  }

  const wsDep = ['ws', 'socket.io', '@fastify/websocket', '@hono/node-ws', 'partysocket'].find(
    (name) => deps.has(name),
  );
  const wsSource = wsDep ? null : await scanFor(project, ['WebSocketServer', 'new WebSocket(']);
  check(
    checks,
    'wss-bridge',
    wsDep || wsSource ? 'ok' : 'info',
    wsDep
      ? `检测到实时通信依赖 ${wsDep}`
      : wsSource
        ? `源码中出现 WebSocket：${wsSource.file}`
        : '未检测到 WSS/实时通信；无设备桥接需求可忽略',
  );

  const docker =
    (await exists(join(project, 'docker-compose.yml'))) ||
    (await exists(join(project, 'compose.yml'))) ||
    (await exists(join(project, 'Dockerfile')));
  check(
    checks,
    'docker',
    docker ? 'info' : 'info',
    docker ? '检测到 Docker 配置（可选）' : '未检测到 Docker 配置（可选，不作为 profile 必需）',
  );

  const migrations = await firstExisting(project, [
    'prisma/schema.prisma',
    'drizzle.config.ts',
    'knexfile.ts',
    'migrations',
    'db/migrations',
  ]);
  check(
    checks,
    'migrations',
    migrations ? 'ok' : 'info',
    migrations ? `检测到数据库迁移入口 ${migrations}` : '未检测到数据库迁移入口；无持久化可忽略',
  );

  const testSignal =
    deps.has('vitest') ||
    deps.has('jest') ||
    deps.has('@playwright/test') ||
    (await isDirectory(join(project, 'test'))) ||
    (await isDirectory(join(project, 'tests')));
  check(
    checks,
    'tests',
    testSignal ? 'ok' : 'warn',
    testSignal ? '检测到测试框架或测试目录' : '未检测到测试框架/测试目录',
  );

  const summary: Record<DoctorStatus, number> = { ok: 0, warn: 0, error: 0, info: 0 };
  for (const item of checks) summary[item.status] += 1;

  return {
    project,
    profile: profile.profile,
    checks,
    summary,
  };
}
