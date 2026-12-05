import { readdir, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { DiscoveredProject, SessionAdapter, SessionAdapterLimits } from '../../core/scan/types.js';
import { expandHome, readFirstLine, readJson, toIso } from '../../util/fs.js';

interface ClaudeConfig {
  projects?: Record<string, { lastUsedAt?: unknown; lastSessionAt?: unknown }>;
}

/** Claude Code 的 ~/.claude.json 以绝对路径作为 projects 的键；只读键，不读会话正文。 */
export const claudeCodeAdapter: SessionAdapter = {
  kind: 'claude-code',
  async detect(home) {
    try {
      await stat(join(home, '.claude.json'));
      return true;
    } catch {
      return false;
    }
  },
  async scan(home) {
    const config = await readJson<ClaudeConfig>(join(home, '.claude.json'));
    if (!config?.projects) return [];
    let fallback: string | undefined;
    try {
      fallback = (await stat(join(home, '.claude.json'))).mtime.toISOString();
    } catch {
      /* ignore */
    }
    const projects: DiscoveredProject[] = [];
    for (const [path, value] of Object.entries(config.projects)) {
      if (typeof path !== 'string' || !path.startsWith('/')) continue;
      const lastUsedAt =
        toIso(value?.lastUsedAt) ?? toIso(value?.lastSessionAt) ?? fallback;
      projects.push({
        path,
        ...(lastUsedAt ? { lastUsedAt } : {}),
        evidence: ['claude.json:projects'],
      });
    }
    return projects;
  },
};

interface CodexRecord {
  cwd?: unknown;
  type?: unknown;
  payload?: { cwd?: unknown; session_meta?: { cwd?: unknown } };
}

async function collectJsonl(root: string, maxFiles: number, maxDepth = 6): Promise<string[]> {
  const files: Array<{ path: string; mtime: number }> = [];
  async function walk(dir: string, depth: number): Promise<void> {
    if (depth > maxDepth || files.length >= maxFiles) return;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (files.length >= maxFiles) return;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full, depth + 1);
      } else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
        try {
          files.push({ path: full, mtime: (await stat(full)).mtimeMs });
        } catch {
          /* ignore */
        }
      }
    }
  }
  await walk(root, 0);
  files.sort((a, b) => b.mtime - a.mtime);
  return files.map((file) => file.path);
}

/** Codex 的 rollout 首行是 session_meta；只读首行提取 cwd。 */
export const codexAdapter: SessionAdapter = {
  kind: 'codex',
  async detect(home) {
    try {
      return (await stat(join(home, '.codex', 'sessions'))).isDirectory();
    } catch {
      return false;
    }
  },
  async scan(home, limits: SessionAdapterLimits) {
    const files = await collectJsonl(join(home, '.codex', 'sessions'), limits.maxFiles);
    const projects: DiscoveredProject[] = [];
    for (const file of files) {
      const line = await readFirstLine(file, limits.maxLineBytes);
      if (!line) continue;
      let record: CodexRecord;
      try {
        record = JSON.parse(line) as CodexRecord;
      } catch {
        continue;
      }
      const cwd =
        typeof record.payload?.cwd === 'string'
          ? record.payload.cwd
          : typeof record.payload?.session_meta?.cwd === 'string'
            ? record.payload.session_meta.cwd
            : typeof record.cwd === 'string'
              ? record.cwd
              : undefined;
      if (!cwd || !cwd.startsWith('/')) continue;
      let lastUsedAt: string | undefined;
      try {
        lastUsedAt = (await stat(file)).mtime.toISOString();
      } catch {
        /* ignore */
      }
      projects.push({
        path: cwd,
        ...(lastUsedAt ? { lastUsedAt } : {}),
        evidence: ['codex:session_meta'],
      });
    }
    return projects;
  },
};

interface OpencodeRow {
  worktree?: unknown;
  time_updated?: unknown;
}

/** opencode 的 project 表只读 worktree / time_updated；不碰 account/session 表。 */
export const opencodeAdapter: SessionAdapter = {
  kind: 'opencode',
  async detect(home) {
    try {
      return (await stat(join(home, '.local', 'share', 'opencode', 'opencode.db'))).isFile();
    } catch {
      return false;
    }
  },
  async scan(home) {
    const dbPath = join(home, '.local', 'share', 'opencode', 'opencode.db');
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const rows = db
        .prepare('SELECT worktree, time_updated FROM project')
        .all() as unknown as OpencodeRow[];
      return rows
        .filter((row): row is { worktree: string; time_updated?: unknown } => typeof row.worktree === 'string')
        .map((row) => ({
          path: row.worktree,
          ...(toIso(row.time_updated) ? { lastUsedAt: toIso(row.time_updated) } : {}),
          evidence: ['opencode:project'],
        }));
    } finally {
      db.close();
    }
  },
};

interface DshWorkspaceFile {
  tables?: {
    workspaces?: Record<
      string,
      {
        path?: unknown;
        updatedAt?: unknown;
        lastUsedAt?: unknown;
      }
    >;
  };
}

function dshHome(home: string): string {
  const configured = process.env['DSH_HOME'];
  return configured ? resolve(expandHome(configured, home)) : join(home, '.dsh');
}

/** DeepSeek Harness 的 workspace.json 只读 path / updatedAt；不碰 session 正文。 */
export const deepseekHarnessAdapter: SessionAdapter = {
  kind: 'deepseek-harness',
  async detect(home) {
    try {
      return (await stat(join(dshHome(home), 'storages', 'workspace.json'))).isFile();
    } catch {
      return false;
    }
  },
  async scan(home) {
    const file = join(dshHome(home), 'storages', 'workspace.json');
    const data = await readJson<DshWorkspaceFile>(file);
    const workspaces = data?.tables?.workspaces;
    if (!workspaces) return [];
    const projects: DiscoveredProject[] = [];
    for (const workspace of Object.values(workspaces)) {
      if (!workspace || typeof workspace.path !== 'string') continue;
      const lastUsedAt = toIso(workspace.updatedAt) ?? toIso(workspace.lastUsedAt);
      projects.push({
        path: workspace.path,
        ...(lastUsedAt ? { lastUsedAt } : {}),
        evidence: ['dsh:workspace'],
      });
    }
    return projects;
  },
};

interface CodeBuddyRecord {
  cwd?: unknown;
  timestamp?: unknown;
}

/** CodeBuddy 的 project 目录下是会话 JSONL；只读首行 cwd。 */
export const codeBuddyAdapter: SessionAdapter = {
  kind: 'codebuddy',
  async detect(home) {
    try {
      return (await stat(join(home, '.codebuddy', 'projects'))).isDirectory();
    } catch {
      return false;
    }
  },
  async scan(home, limits: SessionAdapterLimits) {
    const root = join(home, '.codebuddy', 'projects');
    let dirs;
    try {
      dirs = await readdir(root, { withFileTypes: true });
    } catch {
      return [];
    }
    const projects: DiscoveredProject[] = [];
    let remaining = limits.maxFiles;
    for (const dir of dirs) {
      if (!dir.isDirectory() || remaining <= 0) continue;
      const files = await collectJsonl(join(root, dir.name), remaining, 2);
      if (files.length === 0) continue;
      remaining -= files.length;
      for (const file of files) {
        const line = await readFirstLine(file, limits.maxLineBytes);
        if (!line) continue;
        let record: CodeBuddyRecord;
        try {
          record = JSON.parse(line) as CodeBuddyRecord;
        } catch {
          continue;
        }
        if (typeof record.cwd !== 'string' || !record.cwd.startsWith('/')) continue;
        let lastUsedAt = toIso(record.timestamp);
        if (!lastUsedAt) {
          try {
            lastUsedAt = (await stat(file)).mtime.toISOString();
          } catch {
            /* ignore */
          }
        }
        projects.push({
          path: record.cwd,
          ...(lastUsedAt ? { lastUsedAt } : {}),
          evidence: ['codebuddy:session_cwd'],
        });
      }
    }
    return projects;
  },
};
