#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdir, readFile, rename, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import {
  currentRelease,
  installCapabilities,
  releaseList,
  rollbackCapabilities,
} from '../core/install.js';
import { forgetProjects } from '../core/forget/index.js';
import { readManifest } from '../core/manifest.js';
import { resolvePack } from '../core/pack.js';
import { inspectStatus } from '../core/status.js';
import type { InstallScope, InstalledStatus } from '../core/types.js';
import { readJsonOrJsonc, writeJsonAtomic, writeTextAtomic } from '../util/config.js';
import {
  argValue,
  backupFile,
  exists,
  expandHome,
  hasFlag,
  opcHome,
  readPackageVersion,
} from '../util/fs.js';

type ScopeArg = 'auto' | InstallScope;
type UninstallScope = 'project' | 'global' | 'all';

const CONTRACT_VERSIONS = [1];
const PACK_SCHEMA_VERSIONS = [1, 2];

interface CliError {
  code: string;
  message: string;
  retryable: boolean;
  exitCode: number;
}

function scopeArg(args: string[]): ScopeArg {
  const value = argValue(args, '--scope') ?? 'auto';
  if (value !== 'auto' && value !== 'global' && value !== 'project') {
    throw new Error(`未知 --scope：${value}（可选 auto|global|project）`);
  }
  return value;
}

function uninstallScopeArg(args: string[]): UninstallScope {
  const value = argValue(args, '--scope') ?? 'project';
  if (value !== 'project' && value !== 'global' && value !== 'all') {
    throw new Error(`未知 --scope：${value}（可选 project|global|all）`);
  }
  return value;
}

function projectDirArg(args: string[]): string {
  return resolve(argValue(args, '--project') ?? process.cwd());
}

function resolveScopeHome(args: string[]): {
  scope: InstallScope;
  projectDir: string;
  opcHomeDir: string;
} {
  const requested = scopeArg(args);
  const projectDir = projectDirArg(args);
  const explicit = argValue(args, '--opc-home');
  const projectOpc = resolve(explicit ?? join(projectDir, '.opc'));

  if (requested === 'project') {
    return { scope: 'project', projectDir, opcHomeDir: projectOpc };
  }
  if (requested === 'global') {
    return { scope: 'global', projectDir, opcHomeDir: opcHome(explicit) };
  }
  if (existsSync(join(projectOpc, 'installed.json'))) {
    return { scope: 'project', projectDir, opcHomeDir: projectOpc };
  }
  return { scope: 'global', projectDir, opcHomeDir: opcHome(explicit) };
}

function writeJson(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function deployEmitter(args: string[]): (line: string) => void {
  if (!hasFlag(args, '--jsonl')) return () => undefined;
  return (line) => process.stdout.write(`OPC_DEPLOY ${line}\n`);
}

function ok(command: string, result: unknown, warnings: string[] = []): void {
  writeJson({ ok: true, command, result, warnings });
}

function classify(error: unknown): CliError {
  const raw = error instanceof Error ? error.message : String(error);
  const prefixed = /^(invalid_request|precondition_failed|verification_failed|unsupported|permission_denied|not_found|internal):\s*(.*)$/.exec(
    raw,
  );
  const message = prefixed?.[2] ?? raw;
  const exit = (code: string, retryable = false): CliError => ({
    code,
    message,
    retryable,
    exitCode:
      code === 'invalid_request'
        ? 2
        : code === 'precondition_failed'
          ? 3
          : code === 'verification_failed'
            ? 4
            : code === 'unsupported'
              ? 5
              : code === 'permission_denied'
                ? 6
                : code === 'not_found'
                  ? 7
                  : 1,
  });
  if (/dev .*已存在|dev 安装已存在|--force/.test(message)) {
    return exit('precondition_failed');
  }
  if (/lock|锁/.test(message)) return exit('precondition_failed');
  if (/sha256|manifest\.commit|不一致|校验/.test(message)) {
    return exit('verification_failed');
  }
  if (/permission_denied|allow_apply_forget|未启用/.test(message)) {
    return exit('permission_denied');
  }
  if (/找不到|不存在|缺少 manifest/.test(message)) return exit('not_found');
  if (/未知|非法|需要|必须|至少|参数/.test(message)) return exit('invalid_request');
  return exit('internal');
}

function argValues(args: string[], name: string): string[] {
  const values: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] !== name) continue;
    const value = args[i + 1];
    if (value && !value.startsWith('--')) values.push(value);
  }
  return values;
}

async function resolvePackDirs(
  args: string[],
  required: boolean,
  ref?: string,
  commit?: string,
): Promise<string[]> {
  const explicit = [...argValues(args, '--pack'), ...argValues(args, '--repo')];
  if (explicit.length === 0 && process.env['OPC_PACK_DIR']) {
    explicit.push(process.env['OPC_PACK_DIR']);
  }
  const indexFile = argValue(args, '--pack-index') ?? process.env['OPC_PACK_INDEX'];
  const cacheRoot = resolve(
    argValue(args, '--pack-cache') ??
      process.env['OPC_PACK_CACHE'] ??
      join(opcHome(argValue(args, '--opc-home')), 'pack-cache'),
  );
  if (explicit.length > 0) {
    const dirs: string[] = [];
    for (const pack of explicit) {
      const resolved = await resolvePack({ pack: expandHome(pack), cacheRoot });
      dirs.push(resolved.dir);
    }
    return dirs;
  }
  if (indexFile && ref) {
    const resolved = await resolvePack({
      indexFile,
      ref,
      ...(commit ? { commit } : {}),
      cacheRoot,
    });
    return [resolved.dir];
  }
  const current = join(opcHome(argValue(args, '--opc-home')), 'current');
  if (existsSync(join(current, 'manifest.json'))) return [current];
  if (required) {
    throw new Error(
      '需要 --pack <dir|tarball> 或 --pack-index <file>，或在环境中设置 OPC_PACK_DIR / OPC_PACK_INDEX',
    );
  }
  return [current];
}

function nodePath(args: string[]): string {
  const configured = argValue(args, '--node') ?? process.env['OPC_NODE'];
  return configured ? expandHome(configured) : process.execPath;
}

function usage(): void {
  process.stdout.write(`opc-maintain ${readPackageVersion()}

用法：
  opc-maintain install (--pack <dir|tarball> [--pack <dir|tarball>...] | --pack-index <file>) --ref <ref> [--commit <sha>]
                       [--targets auto|all|none|<ids>]
                       [--scope auto|global|project] [--project <dir>]
                       [--profile <id>] [--capabilities <id[,id]>] [--locale zh-cn|en]
                       [--force] [--opc-home <dir>] [--pack-cache <dir>] [--jsonl]
  opc-maintain status [--json] [--scope auto|global|project] [--project <dir>]
  opc-maintain rollback --to <release> [--scope auto|global|project]
                        [--project <dir>] [--jsonl]
  opc-maintain uninstall [--scope project|global|all] [--project <dir>] [--json]
  opc-maintain scan [--pack <dir|tarball>] [--roots <dir[,dir]>] [--max-projects <n>]
                    [--timeout-ms <n>] [--json]
  opc-maintain profile --project <dir> [--pack <dir|tarball>] [--timeout-ms <n>] [--json]
  opc-maintain forget --path <dir> [--path <dir>...]
                      [--source all|<ids>] [--apply]
                      [--allow-apply-forget] [--backup-dir <dir>]
                      [--json|--jsonl]
  opc-maintain --version [--json]

scope：
  auto     ref=dev 默认 project，其他 ref 默认 global
  project  写入 <project>/.opc 和项目级助手配置
  global   写入 ~/.opc 和用户级助手配置

环境变量：
  OPC_HOME        全局默认 ~/.opc
  OPC_PACK_DIR    默认能力包目录或 tarball
  OPC_PACK_INDEX  能力包索引文件
  OPC_PACK_CACHE  tarball 解压缓存目录
  OPC_NODE        Node 可执行文件
  OPC_ALLOW_APPLY_FORGET  设为 1 才允许 projects.forget --apply
  HOME            用户目录
`);
}

async function commandInstall(args: string[]): Promise<void> {
  const ref = argValue(args, '--ref');
  if (!ref) throw new Error('install 需要 --ref <commit|tag>');
  const commit = argValue(args, '--commit');
  if (commit && !/^[0-9a-f]{40}$/.test(commit)) {
    throw new Error('commit 必须是 40 位小写十六进制');
  }
  if (ref !== 'dev' && !commit) {
    throw new Error('发布安装需要 --commit <40 位小写十六进制>');
  }
  const profile = argValue(args, '--profile');
  const capabilities = (argValue(args, '--capabilities') ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  const locale = argValue(args, '--locale');
  if (locale && locale !== 'zh-cn' && locale !== 'en') {
    throw new Error(`未知 --locale：${locale}（可选 zh-cn|en）`);
  }
  const packDirs = await resolvePackDirs(args, true, ref, commit ?? undefined);
  const [packDir, ...extraPacks] = packDirs;
  if (!packDir) throw new Error('至少需要一个能力包');
  const userHome = resolve(argValue(args, '--user-home') ?? homedir());
  const result = await installCapabilities({
    repoRoot: packDir,
    ...(extraPacks.length > 0 ? { packs: extraPacks } : {}),
    ...(argValue(args, '--opc-home') ? { opcHomeDir: argValue(args, '--opc-home') as string } : {}),
    userHome,
    ref,
    scope: scopeArg(args),
    projectDir: projectDirArg(args),
    ...(hasFlag(args, '--force') ? { force: true } : {}),
    ...(commit ? { expectedCommit: commit } : {}),
    targets: argValue(args, '--targets') ?? 'auto',
    ...(profile ? { profile } : {}),
    ...(capabilities.length > 0 ? { capabilities } : {}),
    ...(locale ? { locale } : {}),
    nodePath: nodePath(args),
    emit: deployEmitter(args),
  });
  if (hasFlag(args, '--json')) {
    ok('install', { status: result.status, warnings: result.warnings });
    return;
  }
  if (!hasFlag(args, '--jsonl')) {
    process.stdout.write(
      `✅ 已安装 ${result.status.release}（${result.status.commit}）到 ${result.status.releaseDir}\n`,
    );
    process.stdout.write(
      `   scope: ${result.status.scope ?? 'global'}${result.status.projectDir ? ` (${result.status.projectDir})` : ''}\n`,
    );
    process.stdout.write(
      `   targets: cli=${result.status.targets.cli} assistants=${Object.keys(result.status.targets.assistants).join(',') || '无'}\n`,
    );
    process.stdout.write(
      `   profile: ${result.status.profile ?? 'all'}${result.status.locale ? ` · locale=${result.status.locale}` : ''}\n`,
    );
    for (const warning of result.warnings) process.stdout.write(`⚠ ${warning}\n`);
  }
}

async function commandStatus(args: string[]): Promise<void> {
  const resolved = resolveScopeHome(args);
  const report = await inspectStatus(resolved.opcHomeDir);
  const payload = {
    ...report,
    scope: resolved.scope,
    ...(resolved.scope === 'project' ? { projectDir: resolved.projectDir } : {}),
    opcHome: resolved.opcHomeDir,
    current: await currentRelease(resolved.opcHomeDir),
    releases: await releaseList(resolved.opcHomeDir),
  };
  if (hasFlag(args, '--json')) {
    ok('status', payload);
    return;
  }
  if (!report.installed) {
    process.stdout.write(`未安装（scope=${resolved.scope}，opc-home=${resolved.opcHomeDir}）\n`);
    return;
  }
  process.stdout.write(
    `${report.ok ? '✅' : '⚠'} ${report.installed.release} (${report.installed.commit})\n`,
  );
  process.stdout.write(
    `   scope: ${report.installed.scope ?? resolved.scope}${report.installed.projectDir ? ` (${report.installed.projectDir})` : ''}\n`,
  );
  process.stdout.write(`   release: ${report.installed.releaseDir}\n`);
  process.stdout.write(
    `   targets: ${Object.keys(report.installed.targets.assistants).join(',') || '无'}\n`,
  );
  for (const problem of report.problems) process.stdout.write(`   ⚠ ${problem}\n`);
}

async function commandRollback(args: string[]): Promise<void> {
  const resolved = resolveScopeHome(args);
  const userHome = resolve(argValue(args, '--user-home') ?? homedir());
  const result = await rollbackCapabilities({
    opcHomeDir: resolved.opcHomeDir,
    userHome,
    scope: resolved.scope,
    projectDir: resolved.projectDir,
    ...(argValue(args, '--to') ? { to: argValue(args, '--to') as string } : {}),
    nodePath: nodePath(args),
    emit: deployEmitter(args),
  });
  if (hasFlag(args, '--json')) {
    ok('rollback', { status: result.status, warnings: result.warnings });
    return;
  }
  if (!hasFlag(args, '--jsonl')) {
    process.stdout.write(`✅ 已回滚到 ${result.status.release}（${result.status.commit}）\n`);
    process.stdout.write(
      `   scope: ${result.status.scope ?? resolved.scope}${result.status.projectDir ? ` (${result.status.projectDir})` : ''}\n`,
    );
  }
}

/* -------------------------------- uninstall -------------------------------- */

function stamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

async function moveToBackup(
  source: string,
  backupRoot: string,
  relative: string,
): Promise<string | null> {
  if (!(await exists(source))) return null;
  const target = join(backupRoot, relative);
  await mkdir(dirname(target), { recursive: true });
  try {
    await rename(source, target);
  } catch {
    await cp(source, target, { recursive: true, force: true });
    await rm(source, { recursive: true, force: true });
  }
  return target;
}

async function removeJsonMcp(
  file: string,
  style: 'mcpServers' | 'opencode',
  backupRoot: string,
): Promise<string[]> {
  if (!(await exists(file))) return [];
  const parsed = await readJsonOrJsonc<Record<string, unknown>>(file);
  if (!parsed || typeof parsed !== 'object') {
    return [`${file}: 不是有效 JSON 对象，未修改`];
  }
  const backup = await backupFile(file, backupRoot);
  let changed = false;
  if (style === 'opencode') {
    const mcp = parsed['mcp'];
    if (mcp && typeof mcp === 'object' && !Array.isArray(mcp)) {
      const servers = (mcp as Record<string, unknown>)['servers'];
      if (servers && typeof servers === 'object' && !Array.isArray(servers)) {
        if (Object.hasOwn(servers, 'opc-projects')) {
          delete (servers as Record<string, unknown>)['opc-projects'];
          changed = true;
        }
        if (Object.keys(servers as Record<string, unknown>).length === 0) {
          delete (mcp as Record<string, unknown>)['servers'];
        }
      }
      if (Object.keys(mcp as Record<string, unknown>).length === 0) delete parsed['mcp'];
    }
  } else {
    const servers = parsed['mcpServers'];
    if (servers && typeof servers === 'object' && !Array.isArray(servers)) {
      if (Object.hasOwn(servers, 'opc-projects')) {
        delete (servers as Record<string, unknown>)['opc-projects'];
        changed = true;
      }
      if (Object.keys(servers as Record<string, unknown>).length === 0) delete parsed['mcpServers'];
    }
  }
  if (!changed) {
    return backup ? [`${file}: 未发现 opc-projects，备份 ${backup}`] : [];
  }
  await writeJsonAtomic(file, parsed);
  return [`${file}: 已移除 opc-projects${backup ? `，备份 ${backup}` : ''}`];
}

async function removeTomlSection(file: string, backupRoot: string): Promise<string[]> {
  if (!(await exists(file))) return [];
  const before = await readFile(file, 'utf8');
  const header = '[mcp_servers.opc-projects]';
  const lines = before.split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim() === header);
  if (start < 0) return [];
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^\s*\[/.test(lines[i] ?? '')) {
      end = i;
      break;
    }
  }
  const next = [...lines.slice(0, start), ...lines.slice(end)].join('\n').trimEnd();
  const backup = await backupFile(file, backupRoot);
  await writeTextAtomic(file, next ? `${next}\n` : '');
  return [`${file}: 已移除 ${header}${backup ? `，备份 ${backup}` : ''}`];
}

async function removeDshBlock(file: string, backupRoot: string): Promise<string[]> {
  if (!(await exists(file))) return [];
  const text = await readFile(file, 'utf8');
  const startMarker = '# >>> opc-capabilities:mcp-opc-projects';
  const endMarker = '# <<< opc-capabilities:mcp-opc-projects';
  const start = text.indexOf(startMarker);
  const end = text.indexOf(endMarker);
  if (start < 0 || end < start) return [];
  let after = end + endMarker.length;
  if (text[after] === '\r') after += 1;
  if (text[after] === '\n') after += 1;
  const next = `${text.slice(0, start)}${text.slice(after)}`.replace(/\n{3,}/g, '\n\n');
  const backup = await backupFile(file, backupRoot);
  await writeTextAtomic(file, next);
  return [`${file}: 已移除 opc-projects 配置块${backup ? `，备份 ${backup}` : ''}`];
}

async function uninstallOne(
  opcHomeDir: string,
  userHome: string,
  projectDir: string,
  backupRoot: string,
): Promise<{ removed: boolean; opcHome: string; notes: string[] }> {
  const report = await inspectStatus(opcHomeDir);
  const status = report.installed;
  if (!status) return { removed: false, opcHome: opcHomeDir, notes: [] };
  const notes: string[] = [];

  for (const [assistantId, installed] of Object.entries(status.targets.assistants)) {
    let skillEntries: Array<{ id: string; path?: string }> = installed.skills?.length
      ? installed.skills
      : installed.skill
        ? [{ ...installed.skill, id: assistantId }]
        : [];
    // 旧 installed.json 只记录最后一个 skill；从能力清单补全同一 skill 根下的其它条目。
    if (!installed.skills?.length && installed.skill?.path) {
      const skillRoot = dirname(installed.skill.path);
      const names = status.capabilities
        .filter((entry) => entry.startsWith('skills/'))
        .map((entry) => basename(entry));
      if (names.length > 0) {
        skillEntries = names.map((id) => ({ id, path: join(skillRoot, id) }));
      }
    }
    const movedPaths = new Set<string>();
    for (const entry of skillEntries) {
      if (!entry.path || movedPaths.has(entry.path)) continue;
      movedPaths.add(entry.path);
      const moved = await moveToBackup(
        entry.path,
        join(backupRoot, 'skills', assistantId),
        entry.id ?? 'skill',
      );
      if (moved) notes.push(`${assistantId}/${entry.id ?? 'skill'}: 已备份到 ${moved}`);
    }
    try {
      if (assistantId === 'opencode') {
        const file = installed.mcp?.path
          ? installed.mcp.path.replace(/\.jsonc$/, '.json')
          : join(userHome, '.config', 'opencode', 'opencode.json');
        notes.push(...(await removeJsonMcp(file, 'opencode', backupRoot)));
      } else if (assistantId === 'claude-code') {
        const file = installed.mcp?.path ?? join(userHome, '.claude.json');
        notes.push(...(await removeJsonMcp(file, 'mcpServers', backupRoot)));
      } else if (assistantId === 'codebuddy') {
        const file = installed.mcp?.path ?? join(userHome, '.codebuddy', '.mcp.json');
        notes.push(...(await removeJsonMcp(file, 'mcpServers', backupRoot)));
      } else if (assistantId === 'codex') {
        const file = installed.mcp?.path ?? join(userHome, '.codex', 'config.toml');
        notes.push(...(await removeTomlSection(file, backupRoot)));
      } else if (assistantId === 'deepseek-harness') {
        const dshHome = process.env['DSH_HOME']
          ? resolve(expandHome(process.env['DSH_HOME'], userHome))
          : join(userHome, '.dsh');
        notes.push(
          ...(await removeDshBlock(
            installed.mcp?.path ?? join(dshHome, 'cordis.patch.yml'),
            backupRoot,
          )),
        );
      }
    } catch (error) {
      notes.push(`${assistantId}: 配置清理失败：${(error as Error).message}`);
    }
  }

  const movedRoot = await moveToBackup(
    opcHomeDir,
    join(backupRoot, 'roots'),
    basename(dirname(opcHomeDir)) === '.' ? basename(opcHomeDir) : `${basename(dirname(opcHomeDir))}-${basename(opcHomeDir)}`,
  );
  if (movedRoot) notes.push(`release 根已备份到 ${movedRoot}`);
  void projectDir;
  return { removed: true, opcHome: opcHomeDir, notes };
}

async function commandUninstall(args: string[]): Promise<void> {
  const scope = uninstallScopeArg(args);
  const projectDir = projectDirArg(args);
  const userHome = resolve(argValue(args, '--user-home') ?? homedir());
  const backupRoot = resolve(
    argValue(args, '--backup-dir') ?? process.env['OPC_REMOVE_BACKUP_DIR'] ?? `/tmp/opc-removed-${stamp()}`,
  );
  const targets: Array<{ scope: InstallScope; opcHomeDir: string }> = [];
  const seen = new Set<string>();
  const explicitHome = argValue(args, '--opc-home');
  const addTarget = (targetScope: InstallScope, dir: string): void => {
    const resolved = resolve(dir);
    if (seen.has(resolved)) return;
    seen.add(resolved);
    targets.push({ scope: targetScope, opcHomeDir: resolved });
  };
  if (scope === 'project' || scope === 'all') {
    addTarget('project', explicitHome ?? join(projectDir, '.opc'));
  }
  if (scope === 'global' || scope === 'all') {
    addTarget('global', opcHome(explicitHome));
  }
  const results = [];
  for (const target of targets) {
    results.push(
      await uninstallOne(target.opcHomeDir, userHome, projectDir, backupRoot),
    );
  }
  ok('uninstall', { backupDir: backupRoot, results });
}

/* ----------------------------------- scan ---------------------------------- */

function parseRoots(args: string[]): string[] {
  const roots: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] !== '--roots') continue;
    const value = args[i + 1];
    if (!value) continue;
    for (const item of value.split(',')) {
      if (item.trim()) roots.push(resolve(item.trim()));
    }
  }
  return roots;
}

function runProcess(
  executable: string,
  argv: string[],
  cwd: string,
  timeoutMs: number,
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolvePromise) => {
    execFile(
      executable,
      argv,
      { cwd, timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, windowsHide: true, env: process.env },
      (error, stdout, stderr) => {
        const code =
          typeof (error as { code?: unknown } | null)?.code === 'number'
            ? Number((error as { code: number }).code)
            : error
              ? 1
              : 0;
        resolvePromise({ code, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') });
      },
    );
  });
}

async function commandScan(args: string[]): Promise<void> {
  const [packDir] = await resolvePackDirs(args, false);
  if (!packDir) throw new Error('未找到能力包');
  let entry = join(packDir, 'dist', 'cli', 'project-scan.js');
  if (!existsSync(entry)) {
    const manifest = await readManifest(packDir);
    const capability =
      manifest?.capabilities.find((item) => item.id === 'project-scan') ??
      manifest?.capabilities.find(
        (item) => item.kind === 'cli' && item.entry?.endsWith('project-scan.js'),
      );
    if (capability?.entry) entry = join(packDir, capability.entry);
  }
  if (!existsSync(entry)) {
    throw new Error(`能力包缺少扫描入口：${entry}`);
  }
  const roots = parseRoots(args);
  const maxProjects = argValue(args, '--max-projects');
  const timeoutMs = argValue(args, '--timeout-ms');
  const timeout = Math.max(500, Math.min(Number(timeoutMs ?? 60_000) || 60_000, 120_000));
  const argv = [
    entry,
    '--format',
    'json',
    ...roots.flatMap((root) => ['--roots', root]),
    ...(maxProjects ? ['--max-projects', maxProjects] : []),
    ...(timeoutMs ? ['--timeout-ms', timeoutMs] : []),
  ];
  const result = await runProcess(nodePath(args), argv, packDir, timeout);
  if (result.code !== 0) {
    throw new Error(result.stderr.trim() || `扫描进程退出码 ${result.code}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(result.stdout);
  } catch {
    throw new Error('扫描结果不是有效 JSON');
  }
  ok('scan', parsed);
}


async function commandProfile(args: string[]): Promise<void> {
  const [packDir] = await resolvePackDirs(args, false);
  if (!packDir) throw new Error('未找到能力包');
  let entry = join(packDir, 'dist', 'cli', 'project-profile.js');
  if (!existsSync(entry)) {
    const manifest = await readManifest(packDir);
    const capability =
      manifest?.capabilities.find((item) => item.id === 'project-profile') ??
      manifest?.capabilities.find(
        (item) => item.kind === 'cli' && item.entry?.endsWith('project-profile.js'),
      );
    if (capability?.entry) entry = join(packDir, capability.entry);
  }
  if (!existsSync(entry)) {
    throw new Error(`能力包缺少 profile 入口：${entry}`);
  }
  const project = argValue(args, '--project');
  if (!project) throw new Error('profile 需要 --project <dir>');
  const timeoutMs = argValue(args, '--timeout-ms');
  const timeout = Math.max(500, Math.min(Number(timeoutMs ?? 60_000) || 60_000, 120_000));
  const result = await runProcess(
    nodePath(args),
    [entry, 'detect', '--project', resolve(project), '--format', 'json'],
    packDir,
    timeout,
  );
  if (result.code !== 0) {
    throw new Error(result.stderr.trim() || `profile 进程退出码 ${result.code}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(result.stdout);
  } catch {
    throw new Error('profile 结果不是有效 JSON');
  }
  ok('profile', parsed);
}

/* ---------------------------------- forget --------------------------------- */

async function commandForget(args: string[]): Promise<void> {
  const paths: string[] = [];
  const sources: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const value = args[i + 1];
    if (!value) continue;
    if (args[i] === '--path') paths.push(resolve(value));
    if (args[i] === '--source') sources.push(...value.split(','));
  }
  if (paths.length === 0) throw new Error('至少需要一个 --path <dir>');
  const home = resolve(argValue(args, '--home') ?? homedir());
  const dshHome = argValue(args, '--dsh-home');
  const backupDir = argValue(args, '--backup-dir');
  const maxFiles = argValue(args, '--max-files');
  const apply = hasFlag(args, '--apply');
  if (
    apply &&
    process.env['OPC_ALLOW_APPLY_FORGET'] !== '1' &&
    !hasFlag(args, '--allow-apply-forget')
  ) {
    throw new Error('permission_denied: projects.forget apply 未在本地启用');
  }
  const report = await forgetProjects({
    paths,
    sources: sources.length > 0 ? sources : ['all'],
    apply,
    ...(backupDir ? { backupDir } : {}),
    home,
    ...(dshHome ? { dshHome: resolve(dshHome) } : {}),
    ...(maxFiles ? { maxFiles: Number(maxFiles) } : {}),
  });
  if (hasFlag(args, '--jsonl')) {
    for (const source of report.sources) {
      for (const match of source.matches) {
        const { kind, ...rest } = match;
        process.stdout.write(
          `OPC_PROJECT ${JSON.stringify({
            kind: 'forget-match',
            apply: report.apply,
            matchKind: kind,
            ...rest,
          })}\n`,
        );
      }
      process.stdout.write(
        `OPC_PROJECT ${JSON.stringify({
          kind: 'forget-source',
          apply: report.apply,
          source: source.source,
          implemented: source.implemented,
          detected: source.detected,
          matches: source.matches.length,
          removed: source.removed,
          errors: source.errors,
        })}\n`,
      );
    }
    process.stdout.write(
      `OPC_PROJECT ${JSON.stringify({
        kind: 'forget-summary',
        apply: report.apply,
        backupDir: report.backupDir,
        warnings: report.warnings,
      })}\n`,
    );
    return;
  }
  ok('forget', report);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const command = args[0];
  if (!command || command === 'help' || command === '--help' || command === '-h') {
    usage();
    return;
  }
  if (command === '--version' || command === 'version') {
    const version = readPackageVersion();
    if (hasFlag(args, '--json')) {
      writeJson({
        ok: true,
        command: 'version',
        result: {
          version,
          contractVersions: CONTRACT_VERSIONS,
          packSchemaVersions: PACK_SCHEMA_VERSIONS,
          node: process.version,
        },
        warnings: [],
      });
    } else {
      process.stdout.write(`${version}\n`);
    }
    return;
  }

  if (command === 'install') return commandInstall(args);
  if (command === 'status') return commandStatus(args);
  if (command === 'rollback') return commandRollback(args);
  if (command === 'uninstall') return commandUninstall(args);
  if (command === 'scan') return commandScan(args);
  if (command === 'profile') return commandProfile(args);
  if (command === 'forget') return commandForget(args);
  if (command === 'list') {
    const [packDir] = await resolvePackDirs(
      args,
      true,
      argValue(args, '--ref'),
      argValue(args, '--commit'),
    );
    const manifest = await readManifest(packDir as string);
    if (!manifest) throw new Error('能力包缺少 manifest.json');
    ok('list', manifest);
    return;
  }
  throw new Error(`未知命令：${command}`);
}

main().catch((error) => {
  const info = classify(error);
  process.stderr.write(`opc-maintain 失败：${info.message}\n`);
  if (process.argv.includes('--json') || process.argv.includes('--jsonl')) {
    process.stdout.write(
      `${JSON.stringify({
        ok: false,
        command: process.argv[2] ?? null,
        error: { code: info.code, message: info.message, retryable: info.retryable },
      })}\n`,
    );
  }
  process.exitCode = info.exitCode;
});
