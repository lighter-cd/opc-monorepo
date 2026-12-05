import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { scanProjects } from '../src/core/scan/index.js';

const homes: string[] = [];
const originalDshHome = process.env['DSH_HOME'];

beforeAll(() => {
  delete process.env['DSH_HOME'];
});

afterAll(() => {
  if (originalDshHome === undefined) delete process.env['DSH_HOME'];
  else process.env['DSH_HOME'] = originalDshHome;
});

async function makeHome(): Promise<string> {
  const home = await mkdtemp(join(tmpdir(), 'opc-scan-test-'));
  homes.push(home);
  return home;
}

async function touchDir(path: string): Promise<void> {
  await mkdir(path, { recursive: true });
}

afterEach(async () => {
  for (const home of homes.splice(0)) {
    await rm(home, { recursive: true, force: true });
  }
});

describe('project scan', () => {
  it('collects session metadata without reading conversation content', async () => {
    const home = await makeHome();
    const paths = ['a', 'b', 'c', 'd', 'e', 'f'].map((name) => join(home, 'projects', name));
    for (const path of paths) await touchDir(path);

    await writeFile(
      join(home, '.claude.json'),
      JSON.stringify({
        projects: {
          [paths[0] as string]: { lastUsedAt: '2026-11-01T10:00:00.000Z' },
          [paths[1] as string]: {},
        },
      }),
    );

    const codexDir = join(home, '.codex', 'sessions', '2026', '01', '01');
    await mkdir(codexDir, { recursive: true });
    await writeFile(
      join(codexDir, 'rollout-1.jsonl'),
      `${JSON.stringify({
        type: 'session_meta',
        payload: { cwd: paths[2] },
      })}\n${JSON.stringify({ type: 'message', content: 'SECRET_PROMPT_TEXT' })}\n`,
    );

    const buddyDir = join(home, '.codebuddy', 'projects', 'foo');
    await mkdir(buddyDir, { recursive: true });
    await writeFile(
      join(buddyDir, 's1.jsonl'),
      `${JSON.stringify({ cwd: paths[3], timestamp: '2026-11-02T10:00:00.000Z' })}\n${JSON.stringify({ content: 'SECRET_BUDDY_TEXT' })}\n`,
    );

    const opencodeDir = join(home, '.local', 'share', 'opencode');
    await mkdir(opencodeDir, { recursive: true });
    const db = new DatabaseSync(join(opencodeDir, 'opencode.db'));
    db.exec('CREATE TABLE project (worktree TEXT, time_updated INTEGER)');
    db.prepare('INSERT INTO project (worktree, time_updated) VALUES (?, ?)').run(
      paths[4] as string,
      1_760_000_000_000,
    );
    db.close();

    const dshDir = join(home, '.dsh', 'storages');
    await mkdir(dshDir, { recursive: true });
    await writeFile(
      join(dshDir, 'workspace.json'),
      JSON.stringify({
        tables: {
          workspaces: {
            'workspace-1': {
              path: paths[5],
              updatedAt: '2026-11-03T10:00:00.000Z',
            },
          },
        },
      }),
    );

    const report = await scanProjects({ home });
    expect(report.projects).toHaveLength(6);
    expect(report.projects.map((project) => project.path).sort()).toEqual([...paths].sort());
    const agentBridge = report.projects.find((project) => project.path === paths[0]);
    expect(agentBridge?.agents[0]?.kind).toBe('claude-code');
    expect(agentBridge?.exists).toBe(true);
    expect(JSON.stringify(report)).not.toContain('SECRET_');
    expect(report.sources.find((source) => source.kind === 'codex')?.found).toBe(1);
    expect(report.sources.find((source) => source.kind === 'deepseek-harness')?.found).toBe(1);
  });

  it('filters by roots and marks missing paths as low confidence', async () => {
    const home = await makeHome();
    const kept = join(home, 'kept');
    await touchDir(kept);
    await writeFile(
      join(home, '.claude.json'),
      JSON.stringify({
        projects: {
          [kept]: {},
          [join(home, 'missing')]: {},
          '/outside/project': {},
        },
      }),
    );
    const report = await scanProjects({ home, roots: [home] });
    expect(report.projects.map((project) => project.path)).toContain(kept);
    expect(report.projects.map((project) => project.path)).not.toContain('/outside/project');
    const missing = report.projects.find((project) => project.path === join(home, 'missing'));
    expect(missing?.exists).toBe(false);
    expect(missing?.confidence).toBe('low');
  });
});
