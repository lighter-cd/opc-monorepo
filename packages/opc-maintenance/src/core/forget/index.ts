import { existsSync } from 'node:fs';
import { cp, mkdir, readdir, rename, rm, rmdir } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { expandHome, readFirstLine, readJson, writeJsonAtomic } from '../../util/fs.js';

export type ForgetSourceId =
  | 'codebuddy'
  | 'opencode'
  | 'deepseek-harness'
  | 'claude-code'
  | 'codex';

export interface ForgetMatch {
  source: ForgetSourceId;
  path: string;
  kind: 'project' | 'workspace' | 'session';
  location: string;
  sessionIds?: string[];
  detail?: Record<string, unknown>;
}

export interface ForgetSourceReport {
  source: ForgetSourceId;
  implemented: boolean;
  detected: boolean;
  matches: ForgetMatch[];
  removed: number;
  errors: string[];
}

export interface ForgetReport {
  kind: 'forget';
  version: 1;
  generatedAt: string;
  home: string;
  dshHome: string;
  paths: string[];
  apply: boolean;
  backupDir: string;
  sources: ForgetSourceReport[];
  warnings: string[];
}

export interface ForgetOptions {
  home?: string;
  dshHome?: string;
  paths: string[];
  sources?: string[];
  apply?: boolean;
  backupDir?: string;
  maxFiles?: number;
  maxLineBytes?: number;
}

const ALL_SOURCES: ForgetSourceId[] = [
  'codebuddy',
  'opencode',
  'deepseek-harness',
  'claude-code',
  'codex',
];

const IMPLEMENTED = new Set<ForgetSourceId>(['codebuddy', 'opencode', 'deepseek-harness']);

function normalizePath(value: string): string {
  const resolved = resolve(value);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function samePath(targets: Set<string>, value: string): boolean {
  return targets.has(normalizePath(value));
}

function parseSources(value: string[] | undefined): ForgetSourceId[] {
  const raw = (value && value.length > 0 ? value : ['all'])
    .flatMap((item) => item.split(','))
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  if (raw.includes('all')) return [...ALL_SOURCES];
  const aliases: Record<string, ForgetSourceId> = {
    dsh: 'deepseek-harness',
    'ds-harness': 'deepseek-harness',
    deepseek: 'deepseek-harness',
    'deepseek-harness': 'deepseek-harness',
    opencode: 'opencode',
    codebuddy: 'codebuddy',
    'claude-code': 'claude-code',
    claude: 'claude-code',
    codex: 'codex',
  };
  const selected = raw.map((item) => aliases[item]).filter((item): item is ForgetSourceId => Boolean(item));
  if (selected.length === 0) throw new Error(`未知 --source：${raw.join(',')}`);
  return [...new Set(selected)];
}

async function moveToBackup(source: string, backupRoot: string, relative: string): Promise<string> {
  const destination = join(backupRoot, relative);
  await mkdir(dirname(destination), { recursive: true });
  try {
    await rename(source, destination);
  } catch {
    await cp(source, destination, { recursive: true });
    await rm(source, { recursive: true, force: true });
  }
  return destination;
}

async function backupFile(path: string, backupRoot: string, relative: string): Promise<string> {
  const destination = join(backupRoot, relative);
  await mkdir(dirname(destination), { recursive: true });
  await cp(path, destination);
  return destination;
}

function sqlPlaceholders(count: number): string {
  return Array.from({ length: count }, () => '?').join(',');
}

interface OpenCodeProjectRow {
  id: string;
  worktree: string;
}

async function forgetOpencode(
  home: string,
  targets: Set<string>,
  apply: boolean,
  backupDir: string,
): Promise<ForgetSourceReport> {
  const report: ForgetSourceReport = {
    source: 'opencode',
    implemented: true,
    detected: false,
    matches: [],
    removed: 0,
    errors: [],
  };
  const dbPath = join(home, '.local', 'share', 'opencode', 'opencode.db');
  if (!existsSync(dbPath)) return report;
  report.detected = true;

  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(dbPath, { readOnly: !apply });
  try {
    const tableRows = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table'")
      .all() as unknown as Array<{ name: string }>;
    const tables = new Set(tableRows.map((row) => row.name));
    if (!tables.has('project')) return report;

    const projects = db
      .prepare('SELECT id, worktree FROM project')
      .all() as unknown as OpenCodeProjectRow[];
    const projectDirs = new Map<string, Set<string>>();
    for (const project of projects) projectDirs.set(project.id, new Set([project.worktree]));

    if (tables.has('project_directory')) {
      const dirs = db
        .prepare('SELECT project_id, directory FROM project_directory')
        .all() as unknown as Array<{ project_id: string; directory: string }>;
      for (const row of dirs) {
        const set = projectDirs.get(row.project_id) ?? new Set<string>();
        set.add(row.directory);
        projectDirs.set(row.project_id, set);
      }
    }

    const matched: OpenCodeProjectRow[] = [];
    for (const project of projects) {
      const dirs = projectDirs.get(project.id) ?? new Set([project.worktree]);
      if ([...dirs].some((dir) => samePath(targets, dir))) matched.push(project);
    }

    for (const project of matched) {
      const sessionIds = tables.has('session_v2')
        ? (db.prepare('SELECT id FROM session_v2 WHERE project_id = ?').all(project.id) as unknown as Array<{
            id: string;
          }>).map((row) => row.id)
        : [];
      report.matches.push({
        source: 'opencode',
        path: project.worktree,
        kind: 'project',
        location: `${dbPath}#project=${project.id}`,
        sessionIds,
        detail: { projectId: project.id, sessionCount: sessionIds.length },
      });
    }

    if (!apply || matched.length === 0) return report;

    const backupPath = join(backupDir, 'opencode', 'opencode.db');
    await mkdir(dirname(backupPath), { recursive: true });
    try {
      db.exec(`VACUUM INTO '${backupPath.replaceAll("'", "''")}'`);
    } catch {
      await backupFile(dbPath, backupDir, join('opencode', 'opencode.db'));
    }

    const projectIds = matched.map((project) => project.id);
    const sessionIds = report.matches.flatMap((match) => match.sessionIds ?? []);
    db.exec('PRAGMA foreign_keys = ON');
    db.exec('BEGIN IMMEDIATE');
    try {
      if (tables.has('job') && sessionIds.length > 0) {
        const marks = sqlPlaceholders(sessionIds.length);
        db.prepare(`DELETE FROM job WHERE session_id IN (${marks}) OR child_session_id IN (${marks})`).run(
          ...sessionIds,
          ...sessionIds,
        );
      }
      if (tables.has('automation')) {
        if (projectIds.length > 0) {
          db.prepare(
            `DELETE FROM automation WHERE project_id IN (${sqlPlaceholders(projectIds.length)})`,
          ).run(...projectIds);
        }
        if (sessionIds.length > 0) {
          db.prepare(
            `DELETE FROM automation WHERE session_id IN (${sqlPlaceholders(sessionIds.length)})`,
          ).run(...sessionIds);
        }
      }
      if (tables.has('event') && sessionIds.length > 0) {
        db.prepare(`DELETE FROM event WHERE aggregate_id IN (${sqlPlaceholders(sessionIds.length)})`).run(
          ...sessionIds,
        );
      }
      if (tables.has('event_sequence') && sessionIds.length > 0) {
        db.prepare(
          `DELETE FROM event_sequence WHERE aggregate_id IN (${sqlPlaceholders(sessionIds.length)})`,
        ).run(...sessionIds);
      }
      if (tables.has('session_v2') && projectIds.length > 0) {
        db.prepare(
          `DELETE FROM session_v2 WHERE project_id IN (${sqlPlaceholders(projectIds.length)})`,
        ).run(...projectIds);
      }
      db.prepare(`DELETE FROM project WHERE id IN (${sqlPlaceholders(projectIds.length)})`).run(
        ...projectIds,
      );
      db.exec('COMMIT');
      report.removed = matched.length;
    } catch (error) {
      db.exec('ROLLBACK');
      report.errors.push((error as Error).message);
    }
  } catch (error) {
    report.errors.push((error as Error).message);
  } finally {
    db.close();
  }
  return report;
}

interface DshWorkspace {
  path?: unknown;
  sessionIds?: unknown;
  [key: string]: unknown;
}

interface DshWorkspaceFile {
  global?: Record<string, unknown>;
  tables?: { workspaces?: Record<string, DshWorkspace> };
  [key: string]: unknown;
}

async function forgetDsh(
  dshHome: string,
  targets: Set<string>,
  apply: boolean,
  backupDir: string,
): Promise<ForgetSourceReport> {
  const report: ForgetSourceReport = {
    source: 'deepseek-harness',
    implemented: true,
    detected: false,
    matches: [],
    removed: 0,
    errors: [],
  };
  const workspacePath = join(dshHome, 'storages', 'workspace.json');
  if (!existsSync(workspacePath)) return report;
  report.detected = true;

  const data = await readJson<DshWorkspaceFile>(workspacePath);
  if (!data?.tables?.workspaces) {
    report.errors.push(`无法解析 workspace.json：${workspacePath}`);
    return report;
  }

  const matched = Object.entries(data.tables.workspaces).filter(
    ([, workspace]) =>
      typeof workspace.path === 'string' && samePath(targets, workspace.path),
  );
  for (const [id, workspace] of matched) {
    const sessionIds = Array.isArray(workspace.sessionIds)
      ? workspace.sessionIds.filter((item): item is string => typeof item === 'string')
      : [];
    report.matches.push({
      source: 'deepseek-harness',
      path: String(workspace.path),
      kind: 'workspace',
      location: `${workspacePath}#workspace=${id}`,
      sessionIds,
      detail: { workspaceId: id, sessionCount: sessionIds.length },
    });
  }

  if (!apply || matched.length === 0) return report;

  await backupFile(workspacePath, backupDir, join('deepseek-harness', 'storages', 'workspace.json'));
  const sessionIds = report.matches.flatMap((match) => match.sessionIds ?? []);
  const sessionsRoot = join(dshHome, 'sessions');
  const cacheRoot = join(dshHome, 'storages', 'session_projcache', 'sessions');

  try {
    if (existsSync(sessionsRoot)) {
      const parents = await readdir(sessionsRoot, { withFileTypes: true });
      for (const parent of parents) {
        if (!parent.isDirectory()) continue;
        for (const sessionId of sessionIds) {
          const sessionPath = join(sessionsRoot, parent.name, sessionId);
          if (!existsSync(sessionPath)) continue;
          await moveToBackup(
            sessionPath,
            backupDir,
            join('deepseek-harness', 'sessions', parent.name, sessionId),
          );
        }
        const parentPath = join(sessionsRoot, parent.name);
        const remaining = await readdir(parentPath).catch(() => []);
        if (remaining.length === 0) await rmdir(parentPath).catch(() => undefined);
      }
    }

    if (existsSync(cacheRoot)) {
      const files = await readdir(cacheRoot, { withFileTypes: true });
      for (const file of files) {
        if (!file.isFile() || !sessionIds.some((id) => `${id}.json` === file.name)) continue;
        await moveToBackup(
          join(cacheRoot, file.name),
          backupDir,
          join('deepseek-harness', 'storages', 'session_projcache', 'sessions', file.name),
        );
      }
    }

    for (const [id] of matched) delete data.tables.workspaces[id];
    const global = data.global;
    if (global) {
      const removedIds = new Set(matched.map(([id]) => id));
      if (Array.isArray(global['workspaceIds'])) {
        global['workspaceIds'] = global['workspaceIds'].filter(
          (item) => !removedIds.has(String(item)),
        );
      }
      for (const key of ['archivedSessionIds', 'pinnedSessionIds']) {
        const list = global[key];
        if (Array.isArray(list)) {
          global[key] = list.filter((item) => !sessionIds.includes(String(item)));
        }
      }
    }
    await writeJsonAtomic(workspacePath, data);
    report.removed = matched.length;
  } catch (error) {
    report.errors.push((error as Error).message);
  }
  return report;
}

interface CodeBuddyRecord {
  cwd?: unknown;
}

async function forgetCodebuddy(
  home: string,
  targets: Set<string>,
  apply: boolean,
  backupDir: string,
  maxFiles: number,
  maxLineBytes: number,
): Promise<ForgetSourceReport> {
  const report: ForgetSourceReport = {
    source: 'codebuddy',
    implemented: true,
    detected: false,
    matches: [],
    removed: 0,
    errors: [],
  };
  const root = join(home, '.codebuddy', 'projects');
  if (!existsSync(root)) return report;
  report.detected = true;

  let scanned = 0;
  let dirs;
  try {
    dirs = await readdir(root, { withFileTypes: true });
  } catch (error) {
    report.errors.push((error as Error).message);
    return report;
  }

  for (const dir of dirs) {
    if (!dir.isDirectory() || scanned >= maxFiles) continue;
    const projectDir = join(root, dir.name);
    let matchedPath: string | undefined;
    let sessionCount = 0;
    let files;
    try {
      files = await readdir(projectDir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const file of files) {
      if (scanned >= maxFiles) break;
      if (!file.isFile() || !file.name.endsWith('.jsonl')) continue;
      scanned += 1;
      const line = await readFirstLine(join(projectDir, file.name), maxLineBytes);
      if (!line) continue;
      let record: CodeBuddyRecord;
      try {
        record = JSON.parse(line) as CodeBuddyRecord;
      } catch {
        continue;
      }
      if (typeof record.cwd === 'string' && samePath(targets, record.cwd)) {
        matchedPath = record.cwd;
        sessionCount += 1;
      }
    }
    if (matchedPath) {
      report.matches.push({
        source: 'codebuddy',
        path: matchedPath,
        kind: 'project',
        location: projectDir,
        detail: { sessionCount },
      });
    }
  }

  if (!apply || report.matches.length === 0) return report;

  try {
    for (const match of report.matches) {
      await moveToBackup(
        match.location,
        backupDir,
        join('codebuddy', 'projects', basename(match.location)),
      );
    }
    report.removed = report.matches.length;
  } catch (error) {
    report.errors.push((error as Error).message);
  }
  return report;
}

function skipped(source: ForgetSourceId): ForgetSourceReport {
  return {
    source,
    implemented: false,
    detected: false,
    matches: [],
    removed: 0,
    errors: [],
  };
}

export async function forgetProjects(options: ForgetOptions): Promise<ForgetReport> {
  const home = resolve(options.home ?? homedir());
  const dshHome = resolve(
    expandHome(options.dshHome ?? process.env['DSH_HOME'] ?? join(home, '.dsh'), home),
  );
  const targets = new Set(options.paths.map((path) => normalizePath(path)));
  const selected = parseSources(options.sources);
  const apply = Boolean(options.apply);
  const backupDir = resolve(
    options.backupDir ?? join(tmpdir(), `opc-project-forget-${Date.now()}`),
  );
  const maxFiles = Math.max(1, Math.min(options.maxFiles ?? 5_000, 50_000));
  const maxLineBytes = Math.max(1_024, Math.min(options.maxLineBytes ?? 512 * 1024, 4 * 1024 * 1024));
  const sources: ForgetSourceReport[] = [];
  const warnings: string[] = [];

  for (const source of selected) {
    if (!IMPLEMENTED.has(source)) {
      sources.push(skipped(source));
      warnings.push(`${source}: 尚未实现，跳过`);
      continue;
    }
    if (source === 'opencode') {
      sources.push(await forgetOpencode(home, targets, apply, backupDir));
    } else if (source === 'deepseek-harness') {
      sources.push(await forgetDsh(dshHome, targets, apply, backupDir));
    } else if (source === 'codebuddy') {
      sources.push(
        await forgetCodebuddy(home, targets, apply, backupDir, maxFiles, maxLineBytes),
      );
    }
  }

  return {
    kind: 'forget',
    version: 1,
    generatedAt: new Date().toISOString(),
    home,
    dshHome,
    paths: options.paths.map((path) => resolve(path)),
    apply,
    backupDir,
    sources,
    warnings,
  };
}
