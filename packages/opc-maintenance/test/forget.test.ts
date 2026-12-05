import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { forgetProjects } from '../src/core/forget/index.js';

const homes: string[] = [];

async function makeHome(): Promise<string> {
  const home = await mkdtemp(join(tmpdir(), 'opc-forget-test-'));
  homes.push(home);
  return home;
}

afterEach(async () => {
  for (const home of homes.splice(0)) await rm(home, { recursive: true, force: true });
});

describe('project forget', () => {
  it('removes an opencode project and its sessions, preserving others', async () => {
    const home = await makeHome();
    const dbDir = join(home, '.local', 'share', 'opencode');
    await mkdir(dbDir, { recursive: true });
    const dbPath = join(dbDir, 'opencode.db');
    const db = new DatabaseSync(dbPath);
    db.exec(`
      CREATE TABLE project (id TEXT PRIMARY KEY, worktree TEXT NOT NULL);
      CREATE TABLE project_directory (
        project_id TEXT NOT NULL,
        directory TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES project(id) ON DELETE CASCADE
      );
      CREATE TABLE session_v2 (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES project(id) ON DELETE CASCADE
      );
      CREATE TABLE job (session_id TEXT NOT NULL, child_session_id TEXT);
      CREATE TABLE automation (project_id TEXT, session_id TEXT);
      CREATE TABLE event (aggregate_id TEXT);
      CREATE TABLE event_sequence (aggregate_id TEXT PRIMARY KEY);
    `);
    const target = join(home, 'projects', 'target');
    const other = join(home, 'projects', 'other');
    db.prepare('INSERT INTO project (id, worktree) VALUES (?, ?)').run('p1', target);
    db.prepare('INSERT INTO project (id, worktree) VALUES (?, ?)').run('p2', other);
    db.prepare('INSERT INTO session_v2 (id, project_id) VALUES (?, ?)').run('s1', 'p1');
    db.prepare('INSERT INTO session_v2 (id, project_id) VALUES (?, ?)').run('s2', 'p2');
    db.prepare('INSERT INTO job (session_id, child_session_id) VALUES (?, ?)').run('s1', null);
    db.prepare('INSERT INTO event (aggregate_id) VALUES (?)').run('s1');
    db.prepare('INSERT INTO event_sequence (aggregate_id) VALUES (?)').run('s1');
    db.close();

    const dry = await forgetProjects({ home, paths: [target], sources: ['opencode'], apply: false });
    expect(dry.sources[0]?.matches).toHaveLength(1);
    expect(dry.sources[0]?.removed).toBe(0);

    const applied = await forgetProjects({
      home,
      paths: [target],
      sources: ['opencode'],
      apply: true,
      backupDir: join(home, 'backup'),
    });
    expect(applied.sources[0]?.removed).toBe(1);
    expect(existsSync(join(home, 'backup', 'opencode', 'opencode.db'))).toBe(true);

    const check = new DatabaseSync(dbPath, { readOnly: true });
    const projects = check.prepare('SELECT id FROM project ORDER BY id').all() as unknown as Array<{
      id: string;
    }>;
    const sessions = check.prepare('SELECT id FROM session_v2 ORDER BY id').all() as unknown as Array<{
      id: string;
    }>;
    const events = check.prepare('SELECT aggregate_id FROM event').all() as unknown as Array<{
      aggregate_id: string;
    }>;
    check.close();
    expect(projects.map((row) => row.id)).toEqual(['p2']);
    expect(sessions.map((row) => row.id)).toEqual(['s2']);
    expect(events.map((row) => row.aggregate_id)).toEqual([]);
  });

  it('removes a DeepSeek Harness workspace and its session files', async () => {
    const home = await makeHome();
    const dshHome = join(home, '.dsh');
    const target = join(home, 'projects', 'target');
    const other = join(home, 'projects', 'other');
    await mkdir(join(dshHome, 'storages', 'session_projcache', 'sessions'), { recursive: true });
    await mkdir(join(dshHome, 'sessions', '--target--', 'session-1'), { recursive: true });
    await mkdir(join(dshHome, 'sessions', '--other--', 'session-2'), { recursive: true });
    await writeFile(join(dshHome, 'sessions', '--target--', 'session-1', 'state'), 'x');
    await writeFile(join(dshHome, 'sessions', '--other--', 'session-2', 'state'), 'y');
    await writeFile(
      join(dshHome, 'storages', 'session_projcache', 'sessions', 'session-1.json'),
      '{}',
    );
    await writeFile(
      join(dshHome, 'storages', 'session_projcache', 'sessions', 'session-2.json'),
      '{}',
    );
    await writeFile(
      join(dshHome, 'storages', 'workspace.json'),
      JSON.stringify({
        global: { workspaceIds: ['w1', 'w2'], archivedSessionIds: ['session-1'] },
        tables: {
          workspaces: {
            w1: { path: target, sessionIds: ['session-1'] },
            w2: { path: other, sessionIds: ['session-2'] },
          },
        },
      }),
    );

    const result = await forgetProjects({
      home,
      dshHome,
      paths: [target],
      sources: ['deepseek-harness'],
      apply: true,
      backupDir: join(home, 'backup'),
    });
    expect(result.sources[0]?.removed).toBe(1);
    expect(existsSync(join(dshHome, 'sessions', '--target--', 'session-1'))).toBe(false);
    expect(existsSync(join(dshHome, 'sessions', '--other--', 'session-2'))).toBe(true);
    expect(
      existsSync(join(dshHome, 'storages', 'session_projcache', 'sessions', 'session-1.json')),
    ).toBe(false);
    expect(
      existsSync(join(dshHome, 'storages', 'session_projcache', 'sessions', 'session-2.json')),
    ).toBe(true);

    const workspace = JSON.parse(
      await readFile(join(dshHome, 'storages', 'workspace.json'), 'utf8'),
    ) as {
      global: { workspaceIds: string[]; archivedSessionIds: string[] };
      tables: { workspaces: Record<string, { path: string }> };
    };
    expect(Object.keys(workspace.tables.workspaces)).toEqual(['w2']);
    expect(workspace.global.workspaceIds).toEqual(['w2']);
    expect(workspace.global.archivedSessionIds).toEqual([]);
  });

  it('removes a CodeBuddy project directory without touching other projects', async () => {
    const home = await makeHome();
    const root = join(home, '.codebuddy', 'projects');
    const target = join(home, 'projects', 'target');
    const other = join(home, 'projects', 'other');
    await mkdir(join(root, 'target-dir'), { recursive: true });
    await mkdir(join(root, 'other-dir'), { recursive: true });
    await writeFile(
      join(root, 'target-dir', 's1.jsonl'),
      `${JSON.stringify({ cwd: target })}\n{"content":"secret"}\n`,
    );
    await writeFile(
      join(root, 'other-dir', 's2.jsonl'),
      `${JSON.stringify({ cwd: other })}\n{"content":"secret"}\n`,
    );

    const result = await forgetProjects({
      home,
      paths: [target],
      sources: ['codebuddy'],
      apply: true,
      backupDir: join(home, 'backup'),
    });
    expect(result.sources[0]?.removed).toBe(1);
    expect(existsSync(join(root, 'target-dir'))).toBe(false);
    expect(existsSync(join(root, 'other-dir'))).toBe(true);
    expect(existsSync(join(home, 'backup', 'codebuddy', 'projects', 'target-dir'))).toBe(true);
  });

  it('keeps unimplemented assistants in the report as skipped', async () => {
    const home = await makeHome();
    const report = await forgetProjects({
      home,
      paths: [join(home, 'projects', 'target')],
      sources: ['claude-code'],
      apply: false,
    });
    expect(report.sources[0]?.implemented).toBe(false);
    expect(report.warnings.join('\n')).toContain('claude-code');
  });
});
