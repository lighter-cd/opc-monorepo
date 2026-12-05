/**
 * OPC 本地包安装器。
 *
 * 把分散的安装步骤收成一条命令：
 *   1. @opc/agent-bridge-plugin-opc  -> <state>/plugins/node_modules/@opc/...
 *   2. @opc/maintenance              -> <state>/vendor/opc-maintenance
 *   3. @opc/capabilities             -> <state>/packs/opc-capabilities
 *
 * 两种来源：
 *   - packed（默认）：读取 monorepo 根目录 dist/*.tgz，经 npm 解包到 <state>/install/opc，
 *     再用稳定路径软链到上面三处；
 *   - dev（--dev）：直接软链到 monorepo 源目录，不生成/解包 tgz。capabilities 只把
 *     manifest/package/README 复制、dist/skills 软链，避免把源码目录整套带进能力包。
 *
 * 本模块不打印终端输出；命令层负责展示与 --yes 确认。
 */
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, readdir, rename, rm, symlink } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildWinCommandLine } from '../adapters/win-exec.js';

export const OPC_PLUGIN_ID = 'opc';
export const OPC_PLUGIN_PACKAGE = '@opc/agent-bridge-plugin-opc';
const OPC_MAINTENANCE_PACKAGE = '@opc/maintenance';
const OPC_CAPABILITIES_PACKAGE = '@opc/capabilities';

export interface OpcPackageArtifact {
  version: string;
  /** packed 模式为 tgz 文件；dev 模式为源包目录 */
  path: string;
}

export interface OpcInstallPlan {
  mode: 'dev' | 'packed';
  root: string;
  baseDir: string;
  plugin: OpcPackageArtifact;
  maintenance: OpcPackageArtifact;
  capabilities: OpcPackageArtifact;
  pluginRoot: string;
  pluginTarget: string;
  maintenanceTarget: string;
  packTarget: string;
  installRoot: string;
}

interface PackageMeta {
  name?: string;
  version?: string;
  agentBridge?: {
    entry?: string;
  };
}

function errorCode(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
    ? error.code
    : undefined;
}

function requireVersion(meta: PackageMeta, dir: string): string {
  if (typeof meta.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(meta.version)) {
    throw new Error(`包版本非法或缺失：${dir}/package.json`);
  }
  return meta.version;
}

async function readPackageMeta(dir: string): Promise<PackageMeta> {
  const file = join(dir, 'package.json');
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch {
    throw new Error(`缺少 package.json：${file}`);
  }
  try {
    return JSON.parse(text) as PackageMeta;
  } catch {
    throw new Error(`package.json 不是有效 JSON：${file}`);
  }
}

function isOpcRoot(dir: string): boolean {
  return (
    existsSync(join(dir, 'packages', 'opc-maintenance', 'packages', 'agent-bridge-plugin-opc', 'package.json')) &&
    existsSync(join(dir, 'packages', 'opc-capabilities', 'package.json'))
  );
}

function ancestors(start: string): string[] {
  const dirs: string[] = [];
  let current = resolve(start);
  for (;;) {
    dirs.push(current);
    const parent = dirname(current);
    if (parent === current) return dirs;
    current = parent;
  }
}

/** 找到 monorepo 根：显式 --from > OPC_MONOREPO_ROOT > cwd/CLI 所在目录向上查找。 */
export function resolveOpcRoot(explicit?: string): string {
  if (explicit) {
    const dir = resolve(explicit);
    if (!isOpcRoot(dir)) throw new Error(`--from 不是 OPC monorepo 根目录：${dir}`);
    return dir;
  }

  const env = process.env['OPC_MONOREPO_ROOT']?.trim();
  if (env) {
    const dir = resolve(env);
    if (!isOpcRoot(dir)) throw new Error(`OPC_MONOREPO_ROOT 不是 OPC monorepo 根目录：${dir}`);
    return dir;
  }

  const starts = [process.cwd(), dirname(fileURLToPath(import.meta.url))];
  for (const start of starts) {
    for (const dir of ancestors(start)) {
      if (isOpcRoot(dir)) return dir;
    }
  }

  throw new Error(
    '找不到 OPC monorepo 根目录。请在 monorepo 内运行，或显式传 --from <monorepo>。',
  );
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function compareVersions(left: string, right: string): number {
  const a = left.split('.').map((part) => Number.parseInt(part, 10) || 0);
  const b = right.split('.').map((part) => Number.parseInt(part, 10) || 0);
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/** 在 dist 目录里选版本号最高的 tgz。 */
export async function selectLatestTgz(
  distDir: string,
  prefix: string,
): Promise<OpcPackageArtifact> {
  const entries = await readdir(distDir).catch(() => [] as string[]);
  const pattern = new RegExp(`^${escapeRegExp(prefix)}-(\\d+\\.\\d+\\.\\d+)\\.tgz$`);
  const matches: Array<{ name: string; version: string }> = [];
  for (const name of entries) {
    const match = pattern.exec(name);
    if (match?.[1]) matches.push({ name, version: match[1] });
  }
  matches.sort((a, b) => compareVersions(b.version, a.version));
  const best = matches[0];
  if (!best) {
    throw new Error(
      `未找到构建产物：${join(distDir, `${prefix}-*.tgz`)}。请先运行 npm run build:bump。`,
    );
  }
  return { version: best.version, path: join(distDir, best.name) };
}

async function validateDevPackage(
  dir: string,
  label: string,
  buildHint: string,
  required: string[],
): Promise<string> {
  const meta = await readPackageMeta(dir);
  for (const relative of required) {
    if (!existsSync(join(dir, relative))) {
      throw new Error(`dev 模式缺少 ${label} 构建产物：${join(dir, relative)}。请先运行：${buildHint}`);
    }
  }
  return requireVersion(meta, dir);
}

async function resolveDevArtifacts(root: string): Promise<{
  plugin: OpcPackageArtifact;
  maintenance: OpcPackageArtifact;
  capabilities: OpcPackageArtifact;
}> {
  const pluginDir = join(root, 'packages', 'opc-maintenance', 'packages', 'agent-bridge-plugin-opc');
  const maintenanceDir = join(root, 'packages', 'opc-maintenance');
  const capabilitiesDir = join(root, 'packages', 'opc-capabilities');

  const pluginMeta = await readPackageMeta(pluginDir);
  const pluginEntry = pluginMeta.agentBridge?.entry ?? 'dist/plugin.js';
  const pluginVersion = await validateDevPackage(
    pluginDir,
    'OPC 插件',
    'npm run build -w @opc/agent-bridge-plugin-opc',
    [pluginEntry],
  );
  const maintenanceVersion = await validateDevPackage(
    maintenanceDir,
    'opc-maintenance',
    'npm run build -w @opc/maintenance',
    ['dist/cli/opc-maintain.js'],
  );
  const capabilitiesVersion = await validateDevPackage(
    capabilitiesDir,
    'opc-capabilities',
    'npm run build -w @opc/capabilities && npm run manifest -w @opc/capabilities',
    ['manifest.json', 'dist/cli/project-scan.js', 'dist/mcp/server.js', 'skills'],
  );

  return {
    plugin: { version: pluginVersion, path: pluginDir },
    maintenance: { version: maintenanceVersion, path: maintenanceDir },
    capabilities: { version: capabilitiesVersion, path: capabilitiesDir },
  };
}

async function resolvePackedArtifacts(root: string): Promise<{
  plugin: OpcPackageArtifact;
  maintenance: OpcPackageArtifact;
  capabilities: OpcPackageArtifact;
}> {
  const distDir = join(root, 'dist');
  return {
    plugin: await selectLatestTgz(distDir, 'opc-agent-bridge-plugin-opc'),
    maintenance: await selectLatestTgz(distDir, 'opc-maintenance'),
    capabilities: await selectLatestTgz(distDir, 'opc-capabilities'),
  };
}

export async function resolveOpcInstallPlan(options: {
  root?: string;
  dev: boolean;
  baseDir: string;
}): Promise<OpcInstallPlan> {
  const root = resolveOpcRoot(options.root);
  const baseDir = resolve(options.baseDir);
  const pluginRoot = join(baseDir, 'plugins');
  const artifacts = options.dev ? await resolveDevArtifacts(root) : await resolvePackedArtifacts(root);
  return {
    mode: options.dev ? 'dev' : 'packed',
    root,
    baseDir,
    ...artifacts,
    pluginRoot,
    pluginTarget: join(pluginRoot, 'node_modules', '@opc', 'agent-bridge-plugin-opc'),
    maintenanceTarget: join(baseDir, 'vendor', 'opc-maintenance'),
    packTarget: join(baseDir, 'packs', 'opc-capabilities'),
    installRoot: join(baseDir, 'install', 'opc'),
  };
}

function execFileP(
  command: string,
  args: string[],
  options: { cwd: string; maxBuffer: number; windowsHide: boolean },
): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    execFile(command, args, { ...options, encoding: 'utf8' }, (error, stdout, stderr) => {
      if (!error) {
        resolvePromise();
        return;
      }
      const detail = String(stderr || stdout || error.message).trim();
      reject(new Error(detail || error.message));
    });
  });
}

async function runNpmInstall(prefix: string, tarballs: string[]): Promise<void> {
  const args = [
    'install',
    '--no-save',
    '--ignore-scripts',
    '--no-audit',
    '--no-fund',
    '--prefix',
    prefix,
    ...tarballs,
  ];
  const options = { cwd: prefix, maxBuffer: 20 * 1024 * 1024, windowsHide: true };
  try {
    if (process.platform === 'win32') {
      // npm 是 .cmd；用 cmd.exe /c 执行一条完整命令行，避免 shell:true（架构门禁禁止新增）。
      const comspec = process.env['ComSpec'] ?? 'cmd.exe';
      await execFileP(comspec, ['/d', '/s', '/c', buildWinCommandLine('npm.cmd', args)], options);
    } else {
      await execFileP('npm', args, options);
    }
  } catch (error) {
    throw new Error(`安装 OPC 本地包失败：${(error as Error).message}`);
  }
}

async function replaceDir(target: string, source: string): Promise<void> {
  await rm(target, { recursive: true, force: true });
  await mkdir(dirname(target), { recursive: true });
  try {
    await rename(source, target);
  } catch (error) {
    if (errorCode(error) !== 'EXDEV') throw error;
    await cp(source, target, { recursive: true });
    await rm(source, { recursive: true, force: true });
  }
}

async function replaceSymlink(target: string, source: string): Promise<void> {
  await rm(target, { recursive: true, force: true });
  await mkdir(dirname(target), { recursive: true });
  await symlink(resolve(source), target, process.platform === 'win32' ? 'junction' : 'dir');
}

async function replaceCopyDir(target: string, source: string): Promise<void> {
  const temp = `${target}.tmp-${process.pid}`;
  await mkdir(dirname(target), { recursive: true });
  await rm(temp, { recursive: true, force: true });
  try {
    await cp(source, temp, { recursive: true });
    await rm(target, { recursive: true, force: true });
    await rename(temp, target);
  } catch (error) {
    await rm(temp, { recursive: true, force: true });
    throw error;
  }
}

async function installDevPack(target: string, source: string): Promise<void> {
  await rm(target, { recursive: true, force: true });
  await mkdir(target, { recursive: true });
  for (const file of ['manifest.json', 'package.json', 'README.md']) {
    const from = join(source, file);
    if (existsSync(from)) await cp(from, join(target, file));
  }
  for (const dir of ['dist', 'skills']) {
    const from = join(source, dir);
    if (!existsSync(from)) throw new Error(`能力包源目录缺少 ${from}`);
    await replaceSymlink(join(target, dir), from);
  }
}

function assertPackage(path: string, label: string): void {
  if (!existsSync(join(path, 'package.json'))) {
    throw new Error(`npm 解包后缺少 ${label}：${path}`);
  }
}

/** 按 plan 安装；packed 模式会先 npm 解包到 <base>/install/opc，再建立稳定软链。 */
export async function installOpcPlan(plan: OpcInstallPlan): Promise<void> {
  if (plan.mode === 'dev') {
    await replaceSymlink(plan.pluginTarget, plan.plugin.path);
    await replaceSymlink(plan.maintenanceTarget, plan.maintenance.path);
    await installDevPack(plan.packTarget, plan.capabilities.path);
    return;
  }

  await mkdir(dirname(plan.installRoot), { recursive: true });
  const staging = await mkdtemp(join(dirname(plan.installRoot), '.opc-install-'));
  try {
    await runNpmInstall(staging, [
      plan.plugin.path,
      plan.maintenance.path,
      plan.capabilities.path,
    ]);
    const modules = join(staging, 'node_modules');
    const pluginDir = join(modules, '@opc', 'agent-bridge-plugin-opc');
    const maintenanceDir = join(modules, '@opc', 'maintenance');
    const capabilitiesDir = join(modules, '@opc', 'capabilities');
    assertPackage(pluginDir, OPC_PLUGIN_PACKAGE);
    assertPackage(maintenanceDir, OPC_MAINTENANCE_PACKAGE);
    assertPackage(capabilitiesDir, OPC_CAPABILITIES_PACKAGE);
    await replaceDir(plan.installRoot, staging);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }

  const modules = join(plan.installRoot, 'node_modules');
  await replaceSymlink(plan.pluginTarget, join(modules, '@opc', 'agent-bridge-plugin-opc'));
  await replaceSymlink(plan.maintenanceTarget, join(modules, '@opc', 'maintenance'));
  // capabilities 会被 opc-maintain 复制进项目 release；生产模式必须是真实目录，
  // 否则 release 会变成指向 installRoot 的软链，下次升级后旧 release 失效。
  await replaceCopyDir(plan.packTarget, join(modules, '@opc', 'capabilities'));
}
