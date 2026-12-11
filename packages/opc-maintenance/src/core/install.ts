import { execFileSync } from 'node:child_process';
import { chmod, cp, lstat, mkdir, mkdtemp, readdir, readFile, readlink, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { existsSync } from 'node:fs';
import {
  ASSISTANT_ADAPTERS,
  assistantById,
  mcpServerEntry,
} from '../adapters/assistants/index.js';
import type {
  InstallResult,
  InstallScope,
  InstalledAssistantStatus,
  InstalledStatus,
  Manifest,
  RollbackResult,
} from './types.js';
import { capabilityPathForLocale, readManifest, verifyManifest } from './manifest.js';
import { composePacks } from './compose.js';
import { readStatus, statusPath } from './status.js';
import { exists, isDirectory, sanitizeRef, expandHome, readPackageVersion } from '../util/fs.js';
import { writeJsonAtomic } from '../util/config.js';

export interface InstallOptions {
  repoRoot: string;
  opcHomeDir?: string;
  userHome: string;
  ref: string;
  scope?: 'auto' | InstallScope;
  projectDir?: string;
  force?: boolean;
  expectedCommit?: string;
  targets?: string;
  /** 能力 profile；缺省安装 manifest 中全部能力。 */
  profile?: string;
  /** 精确能力 ID 列表（优先于 profile）；由 project-profile 检测结果给出。 */
  capabilities?: string[];
  /** skill 语言；缺省使用 capability.path。 */
  locale?: string;
  nodePath?: string;
  /** 额外能力包目录；存在时与 repoRoot 组合安装。 */
  packs?: string[];
  emit?: (line: string) => void;
  now?: () => string;
}

/** dev 默认项目级；发布 ref 默认全局。显式 --scope 优先。 */
export function resolveInstallScope(
  requested: 'auto' | InstallScope | undefined,
  ref: string,
): InstallScope {
  if (requested === 'global' || requested === 'project') return requested;
  return ref === 'dev' ? 'project' : 'global';
}

interface ApplyResult {
  cli: boolean;
  assistants: Record<string, InstalledAssistantStatus>;
  warnings: string[];
}

const SKIP_COPY = new Set([
  '.git',
  '.opc',
  '.opencode',
  'node_modules',
  'test',
  'coverage',
  'data',
  'artifacts',
  'opencode.json',
  'opencode.jsonc',
  '.DS_Store',
]);

async function copyRelease(repoRoot: string, releaseDir: string): Promise<void> {
  // 项目级安装时 repoRoot 可能包含 releaseDir（repoRoot 的 .opc 子目录）。
  // 先复制到系统临时目录，再移动到目标，避免 cp 拒绝“复制到自己子目录”。
  const stagingRoot = await mkdtemp(join(tmpdir(), 'opc-release-copy-'));
  const staging = join(stagingRoot, 'payload');
  try {
    await cp(repoRoot, staging, {
      recursive: true,
      filter: (source) => !SKIP_COPY.has(basename(source)),
    });
    await rm(releaseDir, { recursive: true, force: true });
    await mkdir(dirname(releaseDir), { recursive: true });
    try {
      await rename(staging, releaseDir);
    } catch {
      await cp(staging, releaseDir, { recursive: true });
    }
  } finally {
    await rm(stagingRoot, { recursive: true, force: true });
  }
}

async function switchCurrent(opcHomeDir: string, releaseDir: string): Promise<'symlink' | 'copy'> {
  const current = join(opcHomeDir, 'current');
  const temp = join(opcHomeDir, `current.tmp.${process.pid}`);
  await rm(temp, { recursive: true, force: true });
  try {
    await symlink(releaseDir, temp, 'dir');
    await rm(current, { recursive: true, force: true });
    await rename(temp, current);
    return 'symlink';
  } catch {
    await rm(temp, { recursive: true, force: true });
    const staging = join(opcHomeDir, `current.staging.${process.pid}`);
    await rm(staging, { recursive: true, force: true });
    await cp(releaseDir, staging, { recursive: true });
    await rm(current, { recursive: true, force: true });
    await rename(staging, current);
    return 'copy';
  }
}

async function writeLock(opcHomeDir: string): Promise<string> {
  await mkdir(opcHomeDir, { recursive: true });
  const lock = join(opcHomeDir, 'install.lock');
  try {
    await writeFile(lock, String(process.pid), { flag: 'wx' });
  } catch {
    throw new Error(`已有部署进程持有锁：${lock}；若确认无进程，请删除该文件`);
  }
  return lock;
}

async function releaseLock(lock: string): Promise<void> {
  await rm(lock, { force: true });
}

function parseTargets(targets: string | undefined, detected: string[]): {
  cli: boolean;
  assistants: string[];
} {
  const value = (targets ?? 'auto').trim();
  if (value === 'none') return { cli: false, assistants: [] };
  if (value === 'all') return { cli: true, assistants: ASSISTANT_ADAPTERS.map((a) => a.id) };
  if (value === 'auto') return { cli: true, assistants: detected };
  const parts = value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  return {
    cli: parts.includes('cli') || parts.length === 0,
    assistants: parts.filter((item) => item !== 'cli'),
  };
}

function selectCapabilities(
  manifest: Manifest,
  profileId: string | undefined,
  capabilityIds?: string[],
): Manifest['capabilities'] {
  const explicit = capabilityIds?.filter(Boolean) ?? [];
  if (explicit.length === 0 && !profileId) return manifest.capabilities;
  let selected: string[];
  if (explicit.length > 0) {
    const known = new Set(manifest.capabilities.map((capability) => capability.id));
    for (const id of explicit) {
      if (!known.has(id)) throw new Error(`未知能力：${id}`);
    }
    selected = explicit;
  } else {
    const profile = manifest.profiles?.[profileId as string];
    if (!profile) throw new Error(`未知能力 profile：${profileId}`);
    selected = profile.capabilities;
  }
  const wanted = new Set(selected);
  // CLI/MCP 是通用工具，不随项目类型裁剪；skill 只安装 profile 选中的。
  return manifest.capabilities.filter(
    (capability) =>
      capability.kind !== 'skill' || capability.id === 'project-discovery' || wanted.has(capability.id),
  );
}

async function applyTargets(options: {
  releaseDir: string;
  manifest: Manifest;
  capabilities: Manifest['capabilities'];
  opcHomeDir: string;
  userHome: string;
  targets: string | undefined;
  nodePath: string;
  scope: InstallScope;
  projectDir: string;
  locale?: string;
}): Promise<ApplyResult> {
  const detected: string[] = [];
  for (const adapter of ASSISTANT_ADAPTERS) {
    if (await adapter.detect(options.userHome)) detected.push(adapter.id);
  }
  const selection = parseTargets(options.targets, detected);
  const warnings: string[] = [];
  const assistants: Record<string, InstalledAssistantStatus> = {};

  if (selection.cli) {
    const binDir = join(options.opcHomeDir, 'bin');
    await mkdir(binDir, { recursive: true });
    for (const capability of options.capabilities) {
      if (capability.kind !== 'cli' || !capability.entry) continue;
      const target = join(options.releaseDir, capability.entry);
      try {
        await chmod(target, 0o755);
      } catch {
        /* ignore */
      }
      const shim = join(binDir, capability.id);
      await rm(shim, { force: true });
      try {
        await symlink(target, shim);
      } catch {
        await cp(target, shim);
        await chmod(shim, 0o755);
      }
    }
  }

  const skillCapabilities = options.capabilities.filter(
    (capability) => capability.kind === 'skill' && capability.path,
  );
  const mcpCapability = options.capabilities.find(
    (capability) => capability.kind === 'mcp' && capability.entry,
  );
  const serverPath = mcpCapability
    ? join(options.opcHomeDir, 'current', mcpCapability.entry as string)
    : '';

  for (const id of selection.assistants) {
    const adapter = assistantById(id);
    if (!adapter) {
      warnings.push(`未知助手 target：${id}`);
      continue;
    }
    const installed: InstalledAssistantStatus = { skills: [] };
    for (const capability of skillCapabilities) {
      const skillName = capability.id;
      const source = join(
        options.releaseDir,
        capabilityPathForLocale(capability, options.locale) ?? (capability.path as string),
      );
      const result = await adapter.installSkill(options.userHome, skillName, source, {
        scope: options.scope,
        projectDir: options.projectDir,
      });
      const entry = result.ok
        ? { id: skillName, ok: true, path: result.path, mode: result.mode }
        : { id: skillName, ok: false, error: result.error };
      installed.skills?.push(entry);
      if (result.ok) {
        installed.skill = { ok: true, path: result.path, mode: result.mode };
      } else {
        installed.skill = { ok: false, error: result.error };
        warnings.push(`${adapter.id} skill 安装失败：${result.error ?? '未知错误'}`);
      }
    }
    if (mcpCapability) {
      const result = await adapter.installMcp(
        options.userHome,
        mcpServerEntry(mcpCapability.id, options.nodePath, serverPath, {
          OPC_HOME: options.opcHomeDir,
        }),
        { scope: options.scope, projectDir: options.projectDir },
      );
      if (result.ok) {
        installed.mcp = { ok: true, path: result.path };
      } else {
        installed.mcp = { ok: false, error: result.error, manual: result.manual };
        warnings.push(`${adapter.id} MCP 配置未自动写入：${result.error ?? '未知错误'}`);
      }
    }
    assistants[adapter.id] = installed;
  }

  return { cli: selection.cli, assistants, warnings };
}

function statusFor(options: {
  manifest: Manifest;
  capabilities: Manifest['capabilities'];
  releaseDir: string;
  targets: ApplyResult;
  installedAt: string;
  scope: InstallScope;
  projectDir: string;
  commit?: string;
  ref?: string;
  previous?: InstalledStatus | null;
  profile?: string;
  locale?: string;
}): InstalledStatus {
  const entries = options.capabilities
    .map((capability) =>
      capability.entry ?? capabilityPathForLocale(capability, options.locale) ?? capability.path,
    )
    .filter((value): value is string => Boolean(value));
  const commit = options.commit ?? options.manifest.commit;
  return {
    schemaVersion: 2,
    version: options.manifest.release,
    release: options.manifest.release,
    ref: options.ref ?? options.manifest.ref,
    commit: options.commit ?? options.manifest.commit,
    releaseDir: options.releaseDir,
    installedAt: options.installedAt,
    scope: options.scope,
    ...(options.scope === 'project' ? { projectDir: options.projectDir } : {}),
    ...(options.profile ? { profile: options.profile } : {}),
    ...(options.locale ? { locale: options.locale } : {}),
    targets: { cli: options.targets.cli, assistants: options.targets.assistants },
    capabilities: entries,
    minNode: options.manifest.minNode,
    pack: {
      id: options.manifest.packId ?? 'opc-capabilities',
      version: options.manifest.release,
      ref: options.ref ?? options.manifest.ref,
      commit,
    },
    ...(options.manifest.packs ? { packs: options.manifest.packs } : {}),
    maintainer: {
      id: 'opc-maintenance',
      version: readPackageVersion(),
    },
    ...(options.previous
      ? {
          previous: {
            releaseDir: options.previous.releaseDir,
            ...(options.previous.ref ? { ref: options.previous.ref } : {}),
            ...(options.previous.commit ? { commit: options.previous.commit } : {}),
          },
        }
      : {}),
  };
}

async function ensureProjectOpcIgnored(opcHomeDir: string): Promise<void> {
  const ignore = join(opcHomeDir, '.gitignore');
  if (!(await exists(ignore))) await writeFile(ignore, '*\n', 'utf8');
}

export async function installCapabilities(options: InstallOptions): Promise<InstallResult> {
  const emit = options.emit ?? (() => undefined);
  const now = options.now ?? (() => new Date().toISOString());
  const repoRoot = resolve(options.repoRoot);
  const userHome = resolve(expandHome(options.userHome));
  const projectDir = resolve(options.projectDir ?? process.cwd());
  let lock: string | undefined;
  try {
    let manifest = await readManifest(repoRoot);
    if (!manifest) throw new Error(`找不到 manifest.json：${repoRoot}`);
    const extraPacks = (options.packs ?? []).map((pack) => resolve(pack));
    const scope = resolveInstallScope(options.scope, options.ref);
    const opcHomeDir = resolve(
      expandHome(
        options.opcHomeDir ?? (scope === 'project' ? join(projectDir, '.opc') : '~/.opc'),
      ),
    );
    const existing = await readStatus(opcHomeDir);
    if (
      !options.force &&
      scope === 'project' &&
      existing?.ref === 'dev' &&
      options.ref !== 'dev'
    ) {
      throw new Error(
        `项目级 dev 安装已存在（${existing.releaseDir}）；拒绝用 ${options.ref} 覆盖。确认要切换请加 --force`,
      );
    }

    await mkdir(opcHomeDir, { recursive: true });
    if (scope === 'project') await ensureProjectOpcIgnored(opcHomeDir);
    lock = await writeLock(opcHomeDir);
    emit(
      JSON.stringify({
        phase: 'start',
        ref: options.ref,
        release: manifest.release,
        scope,
        ...(scope === 'project' ? { projectDir } : {}),
        ...(options.profile ? { profile: options.profile } : {}),
        ...(options.locale ? { locale: options.locale } : {}),
      }),
    );
    const composed = extraPacks.length > 0;
    const verified = composed
      ? { manifest, warnings: [] as string[] }
      : await verifyManifest(repoRoot, manifest, {
          expectedRef: options.ref,
          ...(options.expectedCommit ? { expectedCommit: options.expectedCommit } : {}),
        });
    if (options.expectedCommit && existsSync(join(repoRoot, '.git'))) {
      try {
        const head = execFileSync('git', ['rev-parse', 'HEAD'], {
          cwd: repoRoot,
          encoding: 'utf8',
        }).trim();
        if (head !== options.expectedCommit) {
          throw new Error(`git HEAD 与期望 commit 不一致：${head} != ${options.expectedCommit}`);
        }
        emit(JSON.stringify({ phase: 'git', ok: true, head }));
      } catch (error) {
        if ((error as Error).message.includes('不一致')) throw error;
        emit(JSON.stringify({ phase: 'git', ok: false, error: (error as Error).message }));
      }
    }
    emit(JSON.stringify({ phase: 'manifest', ok: true, warnings: verified.warnings.length }));
    const releaseName = sanitizeRef(
      options.expectedCommit ?? (manifest.commit !== 'dev' ? manifest.commit : options.ref),
    );
    const releaseDir = join(opcHomeDir, 'releases', releaseName);
    if (composed) {
      manifest = await composePacks({
        packDirs: [repoRoot, ...extraPacks],
        releaseDir,
        ref: options.ref,
        commit:
          options.expectedCommit ?? (manifest.commit !== 'dev' ? manifest.commit : options.ref),
      });
    } else {
      const realRepo = await realpath(repoRoot).catch(() => repoRoot);
      const realRelease = await realpath(releaseDir).catch(() => releaseDir);
      if (realRepo !== realRelease) {
        await copyRelease(repoRoot, releaseDir);
      }
    }
    const selectedCapabilities = selectCapabilities(manifest, options.profile, options.capabilities);
    emit(JSON.stringify({ phase: 'release', ok: true, releaseDir }));
    const currentMode = await switchCurrent(opcHomeDir, releaseDir);
    emit(JSON.stringify({ phase: 'switch', ok: true, mode: currentMode }));
    const applied = await applyTargets({
      releaseDir,
      manifest,
      capabilities: selectedCapabilities,
      opcHomeDir,
      userHome,
      targets: options.targets,
      nodePath: options.nodePath ?? process.execPath,
      scope,
      projectDir,
      ...(options.locale ? { locale: options.locale } : {}),
    });
    const status = statusFor({
      manifest,
      capabilities: selectedCapabilities,
      releaseDir,
      targets: applied,
      installedAt: now(),
      scope,
      projectDir,
      commit: options.expectedCommit ?? manifest.commit,
      ref: options.ref,
      previous: existing,
      ...(options.profile ? { profile: options.profile } : {}),
      ...(options.locale ? { locale: options.locale } : {}),
    });
    await writeJsonAtomic(statusPath(opcHomeDir), status);
    emit(
      JSON.stringify({
        phase: 'install',
        ok: true,
        targets: Object.keys(applied.assistants),
        cli: applied.cli,
        scope,
      }),
    );
    if (applied.warnings.length) {
      emit(JSON.stringify({ phase: 'warn', warnings: applied.warnings }));
    }
    emit(JSON.stringify({ phase: 'done', ok: true, installedAt: status.installedAt }));
    return { status, warnings: applied.warnings };
  } catch (error) {
    emit(
      JSON.stringify({
        phase: 'fail',
        ok: false,
        errorCode: 'install_failed',
        message: (error as Error).message,
      }),
    );
    throw error;
  } finally {
    if (lock) await releaseLock(lock);
  }
}

export async function rollbackCapabilities(options: {
  opcHomeDir: string;
  userHome: string;
  scope?: InstallScope;
  projectDir?: string;
  to?: string;
  nodePath?: string;
  emit?: (line: string) => void;
  now?: () => string;
}): Promise<RollbackResult> {
  const emit = options.emit ?? (() => undefined);
  const opcHomeDir = resolve(expandHome(options.opcHomeDir));
  const userHome = resolve(expandHome(options.userHome));
  const releasesDir = join(opcHomeDir, 'releases');
  const previous = await readStatus(opcHomeDir);
  const scope = previous?.scope ?? options.scope ?? 'global';
  const projectDir = resolve(previous?.projectDir ?? options.projectDir ?? process.cwd());
  const entries = (await readdir(releasesDir, { withFileTypes: true }).catch(() => []))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
  if (entries.length === 0) throw new Error('没有可回滚的 release');
  const currentName = previous ? basename(previous.releaseDir) : null;
  const targetName =
    options.to ??
    entries
      .filter((name) => name !== currentName)
      .sort()
      .reverse()[0];
  if (!targetName || !entries.includes(targetName)) {
    throw new Error(`找不到回滚目标：${options.to ?? '(previous)'}`);
  }
  const releaseDir = join(releasesDir, targetName);
  emit(JSON.stringify({ phase: 'rollback', ok: true, to: targetName, scope }));
  const currentMode = await switchCurrent(opcHomeDir, releaseDir);
  const manifest = await readManifest(releaseDir);
  if (!manifest) throw new Error(`release 缺少 manifest：${releaseDir}`);
  const assistantIds = previous ? Object.keys(previous.targets.assistants) : [];
  const selectedCapabilities = selectCapabilities(manifest, previous?.profile);
  const applied = await applyTargets({
    releaseDir,
    manifest,
    capabilities: selectedCapabilities,
    opcHomeDir,
    userHome,
    targets: assistantIds.length > 0 ? ['cli', ...assistantIds].join(',') : 'auto',
    nodePath: options.nodePath ?? process.execPath,
    scope,
    projectDir,
    ...(previous?.locale ? { locale: previous.locale } : {}),
  });
  const now = options.now ?? (() => new Date().toISOString());
  const status = statusFor({
    manifest,
    capabilities: selectedCapabilities,
    releaseDir,
    targets: applied,
    installedAt: now(),
    scope,
    projectDir,
    commit: /^[0-9a-f]{7,40}$/.test(targetName) ? targetName : manifest.commit,
    ref: manifest.ref,
    previous,
    ...(previous?.profile ? { profile: previous.profile } : {}),
    ...(previous?.locale ? { locale: previous.locale } : {}),
  });
  await writeJsonAtomic(statusPath(opcHomeDir), status);
  emit(JSON.stringify({ phase: 'switch', ok: true, mode: currentMode }));
  emit(JSON.stringify({ phase: 'done', ok: true, rollbackTo: targetName }));
  return { status, warnings: applied.warnings };
}

export async function releaseList(opcHomeDir: string): Promise<string[]> {
  const dir = join(opcHomeDir, 'releases');
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
}

export async function currentRelease(opcHomeDir: string): Promise<string | null> {
  try {
    const value = await readlink(join(opcHomeDir, 'current'));
    return value;
  } catch {
    const dir = join(opcHomeDir, 'current');
    return (await isDirectory(dir)) ? dir : null;
  }
}

void lstat;
void readFile;
void exists;
