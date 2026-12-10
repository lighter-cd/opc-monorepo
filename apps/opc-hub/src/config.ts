import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const APP_VERSION = '0.1.0';
export const PROJECT_ROOT = fileURLToPath(new URL('..', import.meta.url));

/** 极简 .env 读取（KEY=VALUE，忽略注释与引号）；不存在时静默跳过。 */
function loadDotEnv(): void {
  const path = resolve(PROJECT_ROOT, '.env');
  if (!existsSync(path)) return;
  const text = readFileSync(path, 'utf8');
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

function intEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? Math.trunc(value) : fallback;
}

function boolEnv(name: string, fallback: boolean): boolean {
  const raw = process.env[name]?.trim().toLowerCase();
  if (!raw) return fallback;
  if (['1', 'true', 'yes', 'on'].includes(raw)) return true;
  if (['0', 'false', 'no', 'off'].includes(raw)) return false;
  return fallback;
}

function normalizeBaseUrl(value: string): string {
  return value.replace(/\/+$/, '');
}

export interface Config {
  host: string;
  port: number;
  publicUrl: string;
  dataDir: string;
  dbPath: string;
  publicDir: string;
  adminToken: string | null;
  offlineAfterMs: number;
  offlineKillMs: number;
  taskSilentLostMs: number;
  maxEventsPerTask: number;
  /** hello 成功后自动请求 capabilities.status + projects.scan。 */
  autoScanOnConnect: boolean;
  capabilityRepoUrl: string;
  capabilityRef: string;
  capabilityCommit: string;
  version: string;
}

export function loadConfig(): Config {
  loadDotEnv();
  const port = intEnv('PORT', 8788);
  const host = process.env['HOST'] || '127.0.0.1';
  const dataDir = resolve(PROJECT_ROOT, process.env['DATA_DIR'] || 'data');
  const publicUrl = normalizeBaseUrl(
    process.env['PUBLIC_URL'] || `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${port}`,
  );
  return {
    host,
    port,
    publicUrl,
    dataDir,
    dbPath: resolve(dataDir, 'opc-hub.db'),
    publicDir: resolve(PROJECT_ROOT, 'public'),
    adminToken: process.env['ADMIN_TOKEN'] || null,
    offlineAfterMs: intEnv('OFFLINE_AFTER_MS', 45_000),
    offlineKillMs: intEnv('OFFLINE_KILL_MS', 120_000),
    taskSilentLostMs: intEnv('TASK_SILENT_LOST_MS', 10 * 60_000),
    maxEventsPerTask: intEnv('MAX_EVENTS_PER_TASK', 20_000),
    autoScanOnConnect: boolEnv('AUTO_SCAN_ON_CONNECT', true),
    capabilityRepoUrl: process.env['CAPABILITY_REPO_URL'] || '',
    capabilityRef: process.env['CAPABILITY_REF'] || 'main',
    capabilityCommit: process.env['CAPABILITY_COMMIT'] || '',
    version: APP_VERSION,
  };
}
