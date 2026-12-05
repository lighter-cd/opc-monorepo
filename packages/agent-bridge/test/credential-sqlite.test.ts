import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { agentDefOf, probeCredential, type AgentDef } from '../src/adapters/agent-adapters.js';

/**
 * opencode v2 把凭据从 auth.json 迁到 SQLite 的 credential 表。
 * 这里锁定三件事：v2 库有行就算就绪、空库不被残留 auth.json 骗成就绪、
 * v1（没有凭据库）仍能靠 auth.json 探测。
 */
const base = agentDefOf('opencode');
if (!base) throw new Error('缺少 opencode 适配器');

const dirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'agent-bridge-cred-'));
  dirs.push(dir);
  return dir;
}

function defWith(credential: AgentDef['credential']): AgentDef {
  return { ...base, credential: { envs: [], files: [], loginCommand: 'x', ...credential } };
}

function makeDb(path: string, rows: Array<{ integration: string | null; value: string }> = []): void {
  const db = new Database(path);
  try {
    db.exec(
      'CREATE TABLE credential (id TEXT PRIMARY KEY, integration_id TEXT, label TEXT NOT NULL, value TEXT NOT NULL)',
    );
    const insert = db.prepare(
      'INSERT INTO credential (id, integration_id, label, value) VALUES (?, ?, ?, ?)',
    );
    rows.forEach((row, index) => insert.run(`cred-${index}`, row.integration, 'test', row.value));
  } finally {
    db.close();
  }
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('opencode v2 SQLite 凭据探测', () => {
  it('credential 表有非空记录 → configured（只读存在性）', () => {
    const dir = tempDir();
    const dbPath = join(dir, 'opencode.db');
    makeDb(dbPath, [{ integration: 'opencode-go', value: '{"type":"key","key":"sk-test"}' }]);

    const result = probeCredential(
      defWith({
        sqlite: { paths: [dbPath], table: 'credential', where: 'integration_id IS NOT NULL AND length(trim(value)) > 0' },
      }),
    );
    expect(result.status).toBe('configured');
    expect(result.source).toBe(`sqlite:${dbPath}`);
  });

  it('空 credential 表 + 残留 auth.json → missing（v2 不再读 auth.json）', () => {
    const dir = tempDir();
    const dbPath = join(dir, 'opencode.db');
    const legacy = join(dir, 'auth.json');
    makeDb(dbPath);
    writeFileSync(legacy, '{"opencode-go":{"key":"sk-old"}}');

    const result = probeCredential(
      defWith({
        legacyFiles: [legacy],
        sqlite: { paths: [dbPath], table: 'credential', where: 'integration_id IS NOT NULL AND length(trim(value)) > 0' },
      }),
    );
    expect(result.status).toBe('missing');
  });

  it('空 credential 表 + 自定义 provider 配置 → configured（v2 仍认 opencode.json 的 apiKey）', () => {
    const dir = tempDir();
    const dbPath = join(dir, 'opencode.db');
    const config = join(dir, 'opencode.json');
    makeDb(dbPath);
    writeFileSync(config, '{"provider":{}}');

    const result = probeCredential(
      defWith({
        files: [config],
        sqlite: { paths: [dbPath], table: 'credential', where: 'integration_id IS NOT NULL AND length(trim(value)) > 0' },
      }),
    );
    expect(result.status).toBe('configured');
    expect(result.source).toBe(`file:${config}`);
  });

  it('没有 v2 凭据库时回退到 v1 auth.json', () => {
    const dir = tempDir();
    const legacy = join(dir, 'auth.json');
    writeFileSync(legacy, '{"opencode-go":{"key":"sk-v1"}}');

    const result = probeCredential(
      defWith({
        legacyFiles: [legacy],
        sqlite: { paths: [join(dir, 'opencode.db')], table: 'credential', where: '1' },
      }),
    );
    expect(result.status).toBe('configured');
    expect(result.source).toBe(`file:${legacy}`);
  });

  it('空字符串 value 不算就绪', () => {
    const dir = tempDir();
    const dbPath = join(dir, 'opencode.db');
    makeDb(dbPath, [{ integration: 'opencode-go', value: '   ' }]);

    const result = probeCredential(
      defWith({
        sqlite: { paths: [dbPath], table: 'credential', where: 'integration_id IS NOT NULL AND length(trim(value)) > 0' },
      }),
    );
    expect(result.status).toBe('missing');
  });

  it('凭据库损坏时回退到 v1 证据，不抛错也不伪装 configured', () => {
    const dir = tempDir();
    const dbPath = join(dir, 'opencode.db');
    const legacy = join(dir, 'auth.json');
    writeFileSync(dbPath, 'not a sqlite database');
    writeFileSync(legacy, '{}');

    const result = probeCredential(
      defWith({
        legacyFiles: [legacy],
        sqlite: { paths: [dbPath], table: 'credential', where: '1' },
      }),
    );
    expect(result.status).toBe('configured');
    expect(result.source).toBe(`file:${legacy}`);
  });
});
