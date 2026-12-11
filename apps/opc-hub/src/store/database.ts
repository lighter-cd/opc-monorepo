import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type {
  AgentListItem,
  Capacity,
  ExecutionCapability,
  TaskPhase,
  TaskStatus,
} from '../protocol/types.js';

/* ---------------------------------- records ---------------------------------- */

export interface DeviceRecord {
  deviceId: string;
  owner: string;
  hostname: string;
  platform: string;
  cliVersion: string;
  capabilities: string[];
  plugins: Array<{ id: string; version: number; methods: string[] }>;
  capacity: Capacity | null;
  execution: ExecutionCapability | null;
  agents: AgentListItem[];
  scannedAt: string | null;
  boundAt: string;
  lastSeenAt: string;
  lastConnectedAt: string | null;
  lastDisconnectedAt: string | null;
  helloAt: string | null;
  online: boolean;
  stale: boolean;
}

export type TaskSource = 'platform' | 'remote' | 'unknown';

export interface TaskRecord {
  taskId: string;
  deviceId: string;
  agentType: string;
  cwd: string;
  prompt: string | null;
  args: string[];
  status: TaskStatus;
  phase: TaskPhase | null;
  queuePosition: number | null;
  exitCode: number | null;
  error: string | null;
  errorCode: string | null;
  stopReason: string | null;
  permissionMode: string | null;
  sessionMode: string | null;
  result: string | null;
  diff: string | null;
  changedFiles: string[];
  diffTruncated: boolean;
  feedIncomplete: boolean;
  requestedBy: string | null;
  purpose: string | null;
  source: TaskSource;
  createdAt: string;
  updatedAt: string;
  lastEventAt: string;
  lastEventSeq: number | null;
  pendingAck: boolean;
  lost: boolean;
  interactionId: string | null;
  taskKind: string;
  metadata: Record<string, unknown>;
}

export type MaintenanceStatus =
  | 'awaiting_approval'
  | 'pending'
  | 'success'
  | 'failed'
  | 'timeout'
  | 'cancelled';

export interface MaintenanceRecord {
  id: string;
  deviceId: string;
  plugin: string;
  pluginVersion: number;
  method: string;
  params: Record<string, unknown>;
  status: MaintenanceStatus;
  result: unknown;
  errorCode: string | null;
  errorMessage: string | null;
  requestedBy: string | null;
  purpose: string | null;
  approvedBy: string | null;
  retryOf: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TaskEventRecord {
  id: number;
  taskId: string;
  deviceId: string;
  eventSeq: number | null;
  type: string;
  at: string;
  payload: unknown;
}

export interface TokenRecord {
  tokenHash: string;
  deviceId: string;
  kind: 'device' | 'refresh';
  createdAt: string;
  revokedAt: string | null;
}

export interface AuthCodeRecord {
  codeHash: string;
  codeChallenge: string;
  redirectUri: string;
  state: string | null;
  expiresAt: number;
  consumedAt: string | null;
  createdAt: string;
}

export interface DeviceCodeRecord {
  deviceCodeHash: string;
  userCode: string;
  status: 'pending' | 'confirmed' | 'consumed' | 'denied';
  expiresAt: number;
  intervalS: number;
  createdAt: string;
  confirmedAt: string | null;
}

export interface ConnectionRecord {
  id: string;
  deviceId: string;
  connectedAt: string;
  disconnectedAt: string | null;
  remoteAddr: string | null;
  closeCode: number | null;
  closeReason: string | null;
}

export interface InteractionRecord {
  requestId: string;
  taskId: string;
  deviceId: string;
  kind: string;
  state: string;
  /** bridge 的交互生命周期；pending 才允许继续响应 */
  requestState: string | null;
  responseStatus: string | null;
  errorCode: string | null;
  resultSeq: number | null;
  turnId: string | null;
  expiresAt: string | null;
  payload: Record<string, unknown>;
  responseId: string | null;
  result: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
}

export interface CapacitySample {
  at: string;
  running: number;
  queued: number;
  maxTasks: number;
  maxQueued: number;
}

export type CapabilityStatus = 'missing' | 'installing' | 'installed' | 'outdated' | 'failed';

export interface DeviceCapabilityRecord {
  deviceId: string;
  release: string | null;
  commit: string | null;
  ref: string | null;
  version: string | null;
  targets: Record<string, unknown>;
  status: CapabilityStatus;
  installedAt: string | null;
  lastDeployTaskId: string | null;
  lastError: string | null;
  updatedAt: string;
}

export interface ProjectRecord {
  id: string;
  name: string;
  deviceId: string;
  cwd: string;
  defaultAgent: string | null;
  description: string | null;
  source: string;
  lastSeenAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectCandidateRecord {
  id: number;
  deviceId: string;
  taskId: string | null;
  path: string;
  name: string;
  agents: Array<{ kind: string; lastUsedAt?: string }>;
  confidence: string | null;
  exists: boolean;
  lastUsedAt: string | null;
  imported: boolean;
  createdAt: string;
}

export interface TaskCounts {
  running: number;
  queued: number;
  success: number;
  failed: number;
  cancelled: number;
  timeout: number;
  lost: number;
}

/* ---------------------------------- helpers ---------------------------------- */

export function nowIso(): string {
  return new Date().toISOString();
}

function parseJson<T>(value: unknown, fallback: T): T {
  if (typeof value !== 'string' || value.length === 0) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function bool(value: unknown): boolean {
  return value === 1 || value === true;
}

function nullableString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function nullableNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

type Row = Record<string, unknown>;

function deviceFromRow(row: Row): DeviceRecord {
  return {
    deviceId: String(row['device_id']),
    owner: String(row['owner']),
    hostname: String(row['hostname']),
    platform: String(row['platform']),
    cliVersion: String(row['cli_version']),
    capabilities: parseJson<string[]>(row['capabilities'], []),
    plugins: parseJson<Array<{ id: string; version: number; methods: string[] }>>(
      row['plugins'],
      [],
    ),
    capacity: parseJson<Capacity | null>(row['capacity'], null),
    execution: parseJson<ExecutionCapability | null>(row['execution'], null),
    agents: parseJson<AgentListItem[]>(row['agents'], []),
    scannedAt: nullableString(row['scanned_at']),
    boundAt: String(row['bound_at']),
    lastSeenAt: String(row['last_seen_at']),
    lastConnectedAt: nullableString(row['last_connected_at']),
    lastDisconnectedAt: nullableString(row['last_disconnected_at']),
    helloAt: nullableString(row['hello_at']),
    online: bool(row['online']),
    stale: bool(row['stale']),
  };
}

function taskFromRow(row: Row): TaskRecord {
  return {
    taskId: String(row['task_id']),
    deviceId: String(row['device_id']),
    agentType: String(row['agent_type']),
    cwd: String(row['cwd']),
    prompt: nullableString(row['prompt']),
    args: parseJson<string[]>(row['args'], []),
    status: String(row['status']) as TaskStatus,
    phase: nullableString(row['phase']) as TaskPhase | null,
    queuePosition: nullableNumber(row['queue_position']),
    exitCode: nullableNumber(row['exit_code']),
    error: nullableString(row['error']),
    errorCode: nullableString(row['error_code']),
    stopReason: nullableString(row['stop_reason']),
    permissionMode: nullableString(row['permission_mode']),
    sessionMode: nullableString(row['session_mode']),
    result: nullableString(row['result']),
    diff: nullableString(row['diff']),
    changedFiles: parseJson<string[]>(row['changed_files'], []),
    diffTruncated: bool(row['diff_truncated']),
    feedIncomplete: bool(row['feed_incomplete']),
    requestedBy: nullableString(row['requested_by']),
    purpose: nullableString(row['purpose']),
    source: String(row['source']) as TaskSource,
    createdAt: String(row['created_at']),
    updatedAt: String(row['updated_at']),
    lastEventAt: String(row['last_event_at']),
    lastEventSeq: nullableNumber(row['last_event_seq']),
    pendingAck: bool(row['pending_ack']),
    lost: bool(row['lost']),
    interactionId: nullableString(row['interaction_id']),
    taskKind: nullableString(row['task_kind']) ?? 'task',
    metadata: parseJson<Record<string, unknown>>(row['metadata'], {}),
  };
}

function maintenanceFromRow(row: Row): MaintenanceRecord {
  return {
    id: String(row['id']),
    deviceId: String(row['device_id']),
    plugin: String(row['plugin']),
    pluginVersion: Number(row['plugin_version']),
    method: String(row['method']),
    params: parseJson<Record<string, unknown>>(row['params'], {}),
    status: String(row['status']) as MaintenanceStatus,
    result: parseJson<unknown>(row['result'], null),
    errorCode: nullableString(row['error_code']),
    errorMessage: nullableString(row['error_message']),
    requestedBy: nullableString(row['requested_by']),
    purpose: nullableString(row['purpose']),
    approvedBy: nullableString(row['approved_by']),
    retryOf: nullableString(row['retry_of']),
    createdAt: String(row['created_at']),
    updatedAt: String(row['updated_at']),
  };
}

function eventFromRow(row: Row): TaskEventRecord {
  return {
    id: Number(row['id']),
    taskId: String(row['task_id']),
    deviceId: String(row['device_id']),
    eventSeq: nullableNumber(row['event_seq']),
    type: String(row['type']),
    at: String(row['at']),
    payload: parseJson<unknown>(row['payload'], null),
  };
}

function tokenFromRow(row: Row): TokenRecord {
  return {
    tokenHash: String(row['token_hash']),
    deviceId: String(row['device_id']),
    kind: String(row['kind']) as 'device' | 'refresh',
    createdAt: String(row['created_at']),
    revokedAt: nullableString(row['revoked_at']),
  };
}

function authCodeFromRow(row: Row): AuthCodeRecord {
  return {
    codeHash: String(row['code_hash']),
    codeChallenge: String(row['code_challenge']),
    redirectUri: String(row['redirect_uri']),
    state: nullableString(row['state']),
    expiresAt: Number(row['expires_at']),
    consumedAt: nullableString(row['consumed_at']),
    createdAt: String(row['created_at']),
  };
}

function deviceCodeFromRow(row: Row): DeviceCodeRecord {
  return {
    deviceCodeHash: String(row['device_code_hash']),
    userCode: String(row['user_code']),
    status: String(row['status']) as DeviceCodeRecord['status'],
    expiresAt: Number(row['expires_at']),
    intervalS: Number(row['interval_s']),
    createdAt: String(row['created_at']),
    confirmedAt: nullableString(row['confirmed_at']),
  };
}

function connectionFromRow(row: Row): ConnectionRecord {
  return {
    id: String(row['id']),
    deviceId: String(row['device_id']),
    connectedAt: String(row['connected_at']),
    disconnectedAt: nullableString(row['disconnected_at']),
    remoteAddr: nullableString(row['remote_addr']),
    closeCode: nullableNumber(row['close_code']),
    closeReason: nullableString(row['close_reason']),
  };
}

function interactionFromRow(row: Row): InteractionRecord {
  return {
    requestId: String(row['request_id']),
    taskId: String(row['task_id']),
    deviceId: String(row['device_id']),
    kind: String(row['kind']),
    state: String(row['state']),
    requestState: nullableString(row['request_state']),
    responseStatus: nullableString(row['response_status']),
    errorCode: nullableString(row['error_code']),
    resultSeq: nullableNumber(row['result_seq']),
    turnId: nullableString(row['turn_id']),
    expiresAt: nullableString(row['expires_at']),
    payload: parseJson<Record<string, unknown>>(row['payload'], {}),
    responseId: nullableString(row['response_id']),
    result: parseJson<Record<string, unknown> | null>(row['result'], null),
    createdAt: String(row['created_at']),
    updatedAt: String(row['updated_at']),
  };
}

function capabilityFromRow(row: Row): DeviceCapabilityRecord {
  return {
    deviceId: String(row['device_id']),
    release: nullableString(row['release']),
    commit: nullableString(row['commit_sha']),
    ref: nullableString(row['ref']),
    version: nullableString(row['version']),
    targets: parseJson<Record<string, unknown>>(row['targets'], {}),
    status: String(row['status']) as CapabilityStatus,
    installedAt: nullableString(row['installed_at']),
    lastDeployTaskId: nullableString(row['last_deploy_task_id']),
    lastError: nullableString(row['last_error']),
    updatedAt: String(row['updated_at']),
  };
}

function projectFromRow(row: Row): ProjectRecord {
  return {
    id: String(row['id']),
    name: String(row['name']),
    deviceId: String(row['device_id']),
    cwd: String(row['cwd']),
    defaultAgent: nullableString(row['default_agent']),
    description: nullableString(row['description']),
    source: String(row['source']),
    lastSeenAt: nullableString(row['last_seen_at']),
    createdAt: String(row['created_at']),
    updatedAt: String(row['updated_at']),
  };
}

function candidateFromRow(row: Row): ProjectCandidateRecord {
  return {
    id: Number(row['id']),
    deviceId: String(row['device_id']),
    taskId: nullableString(row['task_id']),
    path: String(row['path']),
    name: String(row['name']),
    agents: parseJson<Array<{ kind: string; lastUsedAt?: string }>>(row['agents'], []),
    confidence: nullableString(row['confidence']),
    exists: bool(row['exists_flag']),
    lastUsedAt: nullableString(row['last_used_at']),
    imported: bool(row['imported']),
    createdAt: String(row['created_at']),
  };
}

/* ---------------------------------- schema ---------------------------------- */

const SCHEMA = `
CREATE TABLE IF NOT EXISTS devices (
  device_id TEXT PRIMARY KEY,
  owner TEXT NOT NULL DEFAULT 'local-admin',
  hostname TEXT NOT NULL DEFAULT '',
  platform TEXT NOT NULL DEFAULT '',
  cli_version TEXT NOT NULL DEFAULT '',
  capabilities TEXT NOT NULL DEFAULT '[]',
  plugins TEXT NOT NULL DEFAULT '[]',
  capacity TEXT,
  execution TEXT,
  agents TEXT NOT NULL DEFAULT '[]',
  scanned_at TEXT,
  bound_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  last_connected_at TEXT,
  last_disconnected_at TEXT,
  hello_at TEXT,
  online INTEGER NOT NULL DEFAULT 0,
  stale INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS device_tokens (
  token_hash TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  created_at TEXT NOT NULL,
  revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_device_tokens_device ON device_tokens(device_id, kind);

CREATE TABLE IF NOT EXISTS auth_codes (
  code_hash TEXT PRIMARY KEY,
  code_challenge TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  state TEXT,
  expires_at INTEGER NOT NULL,
  consumed_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS device_codes (
  device_code_hash TEXT PRIMARY KEY,
  user_code TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  interval_s INTEGER NOT NULL DEFAULT 5,
  created_at TEXT NOT NULL,
  confirmed_at TEXT
);

CREATE TABLE IF NOT EXISTS connections (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  connected_at TEXT NOT NULL,
  disconnected_at TEXT,
  remote_addr TEXT,
  close_code INTEGER,
  close_reason TEXT
);
CREATE INDEX IF NOT EXISTS idx_connections_device ON connections(device_id, connected_at);

CREATE TABLE IF NOT EXISTS tasks (
  task_id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  agent_type TEXT NOT NULL DEFAULT '',
  cwd TEXT NOT NULL DEFAULT '',
  prompt TEXT,
  args TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL,
  phase TEXT,
  queue_position INTEGER,
  exit_code INTEGER,
  error TEXT,
  error_code TEXT,
  stop_reason TEXT,
  permission_mode TEXT,
  session_mode TEXT,
  result TEXT,
  diff TEXT,
  changed_files TEXT NOT NULL DEFAULT '[]',
  diff_truncated INTEGER NOT NULL DEFAULT 0,
  feed_incomplete INTEGER NOT NULL DEFAULT 0,
  requested_by TEXT,
  purpose TEXT,
  source TEXT NOT NULL DEFAULT 'unknown',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_event_at TEXT NOT NULL,
  last_event_seq INTEGER,
  pending_ack INTEGER NOT NULL DEFAULT 0,
  lost INTEGER NOT NULL DEFAULT 0,
  interaction_id TEXT,
  task_kind TEXT NOT NULL DEFAULT 'task',
  metadata TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_tasks_device ON tasks(device_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status, updated_at DESC);

CREATE TABLE IF NOT EXISTS device_capabilities (
  device_id TEXT PRIMARY KEY,
  release TEXT,
  commit_sha TEXT,
  ref TEXT,
  version TEXT,
  targets TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'missing',
  installed_at TEXT,
  last_deploy_task_id TEXT,
  last_error TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  device_id TEXT NOT NULL,
  cwd TEXT NOT NULL,
  default_agent TEXT,
  description TEXT,
  source TEXT NOT NULL DEFAULT 'manual',
  last_seen_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(device_id, cwd)
);
CREATE INDEX IF NOT EXISTS idx_projects_device ON projects(device_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS project_candidates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  device_id TEXT NOT NULL,
  task_id TEXT,
  path TEXT NOT NULL,
  name TEXT NOT NULL,
  agents TEXT NOT NULL DEFAULT '[]',
  confidence TEXT,
  exists_flag INTEGER NOT NULL DEFAULT 0,
  last_used_at TEXT,
  imported INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_project_candidates_device
  ON project_candidates(device_id, id DESC);

CREATE TABLE IF NOT EXISTS task_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  event_seq INTEGER,
  type TEXT NOT NULL,
  at TEXT NOT NULL,
  payload TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_task_events_task ON task_events(task_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_task_events_seq
  ON task_events(task_id, event_seq) WHERE event_seq IS NOT NULL;

CREATE TABLE IF NOT EXISTS capacity_samples (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  device_id TEXT NOT NULL,
  at TEXT NOT NULL,
  running INTEGER NOT NULL,
  queued INTEGER NOT NULL,
  max_tasks INTEGER NOT NULL,
  max_queued INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_capacity_device ON capacity_samples(device_id, id);

CREATE TABLE IF NOT EXISTS interactions (
  request_id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  state TEXT NOT NULL,
  request_state TEXT,
  response_status TEXT,
  error_code TEXT,
  result_seq INTEGER,
  turn_id TEXT,
  expires_at TEXT,
  payload TEXT NOT NULL DEFAULT '{}',
  response_id TEXT,
  result TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_interactions_task ON interactions(task_id, updated_at);

CREATE TABLE IF NOT EXISTS idempotency_keys (
  key TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS maintenance_requests (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  plugin TEXT NOT NULL,
  plugin_version INTEGER NOT NULL,
  method TEXT NOT NULL,
  params TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL,
  result TEXT,
  error_code TEXT,
  error_message TEXT,
  requested_by TEXT,
  purpose TEXT,
  approved_by TEXT,
  retry_of TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_maintenance_device ON maintenance_requests(device_id, created_at);
CREATE INDEX IF NOT EXISTS idx_maintenance_status ON maintenance_requests(status, updated_at);
`;

/* ---------------------------------- store ---------------------------------- */

export class Store {
  private readonly db: DatabaseSync;

  constructor(dbPath: string) {
    mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec(SCHEMA);
    this.ensureColumn('tasks', 'task_kind', "TEXT NOT NULL DEFAULT 'task'");
    this.ensureColumn('tasks', 'metadata', "TEXT NOT NULL DEFAULT '{}'");
    this.ensureColumn('devices', 'plugins', "TEXT NOT NULL DEFAULT '[]'");
    this.ensureColumn('interactions', 'request_state', 'TEXT');
    this.ensureColumn('interactions', 'response_status', 'TEXT');
    this.ensureColumn('interactions', 'error_code', 'TEXT');
    this.ensureColumn('interactions', 'result_seq', 'INTEGER');
    this.db.exec('UPDATE devices SET online = 0, stale = 0;');
    this.db.exec('UPDATE tasks SET pending_ack = 0 WHERE pending_ack = 1;');
  }

  close(): void {
    this.db.close();
  }

  private ensureColumn(table: string, column: string, definition: string): void {
    const columns = this.db.prepare(`PRAGMA table_info(${table})`).all() as Row[];
    if (columns.some((row) => row['name'] === column)) return;
    this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }

  /* -------------------------------- devices -------------------------------- */

  saveDevice(device: DeviceRecord): void {
    this.db
      .prepare(
        `INSERT INTO devices (
          device_id, owner, hostname, platform, cli_version, capabilities, plugins, capacity, execution,
          agents, scanned_at, bound_at, last_seen_at, last_connected_at, last_disconnected_at,
          hello_at, online, stale
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(device_id) DO UPDATE SET
          owner = excluded.owner,
          hostname = excluded.hostname,
          platform = excluded.platform,
          cli_version = excluded.cli_version,
          capabilities = excluded.capabilities,
          plugins = excluded.plugins,
          capacity = excluded.capacity,
          execution = excluded.execution,
          agents = excluded.agents,
          scanned_at = excluded.scanned_at,
          bound_at = excluded.bound_at,
          last_seen_at = excluded.last_seen_at,
          last_connected_at = excluded.last_connected_at,
          last_disconnected_at = excluded.last_disconnected_at,
          hello_at = excluded.hello_at,
          online = excluded.online,
          stale = excluded.stale`,
      )
      .run(
        device.deviceId,
        device.owner,
        device.hostname,
        device.platform,
        device.cliVersion,
        JSON.stringify(device.capabilities),
        JSON.stringify(device.plugins),
        device.capacity ? JSON.stringify(device.capacity) : null,
        device.execution ? JSON.stringify(device.execution) : null,
        JSON.stringify(device.agents),
        device.scannedAt,
        device.boundAt,
        device.lastSeenAt,
        device.lastConnectedAt,
        device.lastDisconnectedAt,
        device.helloAt,
        device.online ? 1 : 0,
        device.stale ? 1 : 0,
      );
  }

  getDevice(deviceId: string): DeviceRecord | null {
    const row = this.db.prepare('SELECT * FROM devices WHERE device_id = ?').get(deviceId) as
      | Row
      | undefined;
    return row ? deviceFromRow(row) : null;
  }

  listDevices(): DeviceRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM devices ORDER BY online DESC, last_seen_at DESC')
      .all() as Row[];
    return rows.map(deviceFromRow);
  }

  saveMaintenance(record: MaintenanceRecord): void {
    this.db
      .prepare(
        `INSERT INTO maintenance_requests (
          id, device_id, plugin, plugin_version, method, params, status, result,
          error_code, error_message, requested_by, purpose, approved_by, retry_of,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          status = excluded.status,
          result = excluded.result,
          error_code = excluded.error_code,
          error_message = excluded.error_message,
          approved_by = excluded.approved_by,
          updated_at = excluded.updated_at`,
      )
      .run(
        record.id,
        record.deviceId,
        record.plugin,
        record.pluginVersion,
        record.method,
        JSON.stringify(record.params),
        record.status,
        record.result === null || record.result === undefined
          ? null
          : JSON.stringify(record.result),
        record.errorCode,
        record.errorMessage,
        record.requestedBy,
        record.purpose,
        record.approvedBy,
        record.retryOf,
        record.createdAt,
        record.updatedAt,
      );
  }

  getMaintenance(id: string): MaintenanceRecord | null {
    const row = this.db
      .prepare('SELECT * FROM maintenance_requests WHERE id = ?')
      .get(id) as Row | undefined;
    return row ? maintenanceFromRow(row) : null;
  }

  listMaintenance(options: { deviceId?: string; limit?: number } = {}): MaintenanceRecord[] {
    const limit = Math.max(1, Math.min(options.limit ?? 20, 200));
    const rows = options.deviceId
      ? (this.db
          .prepare(
            'SELECT * FROM maintenance_requests WHERE device_id = ? ORDER BY created_at DESC LIMIT ?',
          )
          .all(options.deviceId, limit) as Row[])
      : (this.db
          .prepare('SELECT * FROM maintenance_requests ORDER BY created_at DESC LIMIT ?')
          .all(limit) as Row[]);
    return rows.map(maintenanceFromRow);
  }

  bindingOwner(deviceId: string): string | null {
    const row = this.db
      .prepare('SELECT owner FROM devices WHERE device_id = ?')
      .get(deviceId) as Row | undefined;
    return row ? String(row['owner']) : null;
  }

  /* --------------------------------- tokens --------------------------------- */

  insertToken(token: TokenRecord): void {
    this.db
      .prepare(
        'INSERT INTO device_tokens (token_hash, device_id, kind, created_at, revoked_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(token.tokenHash, token.deviceId, token.kind, token.createdAt, token.revokedAt);
  }

  findActiveToken(tokenHash: string, kind: 'device' | 'refresh'): TokenRecord | null {
    const row = this.db
      .prepare(
        'SELECT * FROM device_tokens WHERE token_hash = ? AND kind = ? AND revoked_at IS NULL',
      )
      .get(tokenHash, kind) as Row | undefined;
    return row ? tokenFromRow(row) : null;
  }

  revokeTokensForDevice(deviceId: string): void {
    this.db
      .prepare('UPDATE device_tokens SET revoked_at = ? WHERE device_id = ? AND revoked_at IS NULL')
      .run(nowIso(), deviceId);
  }

  revokeToken(tokenHash: string): void {
    this.db
      .prepare('UPDATE device_tokens SET revoked_at = ? WHERE token_hash = ?')
      .run(nowIso(), tokenHash);
  }

  /* ------------------------------- auth codes ------------------------------- */

  insertAuthCode(code: AuthCodeRecord): void {
    this.db
      .prepare(
        `INSERT INTO auth_codes (code_hash, code_challenge, redirect_uri, state, expires_at, consumed_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        code.codeHash,
        code.codeChallenge,
        code.redirectUri,
        code.state,
        code.expiresAt,
        code.consumedAt,
        code.createdAt,
      );
  }

  getAuthCode(codeHash: string): AuthCodeRecord | null {
    const row = this.db.prepare('SELECT * FROM auth_codes WHERE code_hash = ?').get(codeHash) as
      | Row
      | undefined;
    return row ? authCodeFromRow(row) : null;
  }

  consumeAuthCode(codeHash: string): void {
    this.db
      .prepare('UPDATE auth_codes SET consumed_at = ? WHERE code_hash = ?')
      .run(nowIso(), codeHash);
  }

  /* ------------------------------ device codes ------------------------------ */

  insertDeviceCode(code: DeviceCodeRecord): void {
    this.db
      .prepare(
        `INSERT INTO device_codes (device_code_hash, user_code, status, expires_at, interval_s, created_at, confirmed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        code.deviceCodeHash,
        code.userCode,
        code.status,
        code.expiresAt,
        code.intervalS,
        code.createdAt,
        code.confirmedAt,
      );
  }

  getDeviceCodeByHash(hash: string): DeviceCodeRecord | null {
    const row = this.db
      .prepare('SELECT * FROM device_codes WHERE device_code_hash = ?')
      .get(hash) as Row | undefined;
    return row ? deviceCodeFromRow(row) : null;
  }

  confirmDeviceCodeByUserCode(userCode: string): DeviceCodeRecord | null {
    const row = this.db
      .prepare('SELECT * FROM device_codes WHERE user_code = ?')
      .get(userCode) as Row | undefined;
    if (!row) return null;
    const code = deviceCodeFromRow(row);
    if (code.status !== 'pending') return code;
    if (code.expiresAt < Date.now()) return code;
    this.db
      .prepare("UPDATE device_codes SET status = 'confirmed', confirmed_at = ? WHERE user_code = ?")
      .run(nowIso(), userCode);
    return { ...code, status: 'confirmed', confirmedAt: nowIso() };
  }

  setDeviceCodeStatus(hash: string, status: DeviceCodeRecord['status']): void {
    this.db
      .prepare('UPDATE device_codes SET status = ? WHERE device_code_hash = ?')
      .run(status, hash);
  }

  /* ------------------------------ connections ------------------------------ */

  saveConnection(connection: ConnectionRecord): void {
    this.db
      .prepare(
        `INSERT INTO connections (id, device_id, connected_at, disconnected_at, remote_addr, close_code, close_reason)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           disconnected_at = excluded.disconnected_at,
           close_code = excluded.close_code,
           close_reason = excluded.close_reason`,
      )
      .run(
        connection.id,
        connection.deviceId,
        connection.connectedAt,
        connection.disconnectedAt,
        connection.remoteAddr,
        connection.closeCode,
        connection.closeReason,
      );
  }

  listConnections(deviceId: string, limit = 20): ConnectionRecord[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM connections WHERE device_id = ? ORDER BY connected_at DESC LIMIT ?',
      )
      .all(deviceId, limit) as Row[];
    return rows.map(connectionFromRow);
  }

  /* --------------------------------- tasks --------------------------------- */

  saveTask(task: TaskRecord): void {
    this.db
      .prepare(
        `INSERT INTO tasks (
          task_id, device_id, agent_type, cwd, prompt, args, status, phase, queue_position,
          exit_code, error, error_code, stop_reason, permission_mode, session_mode, result, diff,
          changed_files, diff_truncated, feed_incomplete, requested_by, purpose, source,
          created_at, updated_at, last_event_at, last_event_seq, pending_ack, lost, interaction_id,
          task_kind, metadata
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(task_id) DO UPDATE SET
          device_id = excluded.device_id,
          agent_type = excluded.agent_type,
          cwd = excluded.cwd,
          prompt = COALESCE(excluded.prompt, tasks.prompt),
          args = excluded.args,
          status = excluded.status,
          phase = excluded.phase,
          queue_position = excluded.queue_position,
          exit_code = excluded.exit_code,
          error = excluded.error,
          error_code = excluded.error_code,
          stop_reason = excluded.stop_reason,
          permission_mode = excluded.permission_mode,
          session_mode = excluded.session_mode,
          result = COALESCE(excluded.result, tasks.result),
          diff = COALESCE(excluded.diff, tasks.diff),
          changed_files = excluded.changed_files,
          diff_truncated = excluded.diff_truncated,
          feed_incomplete = excluded.feed_incomplete,
          requested_by = COALESCE(excluded.requested_by, tasks.requested_by),
          purpose = COALESCE(excluded.purpose, tasks.purpose),
          source = excluded.source,
          updated_at = excluded.updated_at,
          last_event_at = excluded.last_event_at,
          last_event_seq = excluded.last_event_seq,
          pending_ack = excluded.pending_ack,
          lost = excluded.lost,
          interaction_id = excluded.interaction_id,
          task_kind = excluded.task_kind,
          metadata = excluded.metadata`,
      )
      .run(
        ...(taskToSqlValues(task) as SQLInputValue[]),
      );
  }

  getTask(taskId: string): TaskRecord | null {
    const row = this.db.prepare('SELECT * FROM tasks WHERE task_id = ?').get(taskId) as
      | Row
      | undefined;
    return row ? taskFromRow(row) : null;
  }

  deleteTaskPlaceholder(taskId: string): void {
    this.db.prepare('DELETE FROM tasks WHERE task_id = ?').run(taskId);
  }

  listTasks(options: {
    deviceId?: string;
    cwd?: string;
    status?: string;
    limit?: number;
    before?: string;
  }): TaskRecord[] {
    const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
    const clauses: string[] = [];
    const values: SQLInputValue[] = [];
    if (options.deviceId) {
      clauses.push('device_id = ?');
      values.push(options.deviceId);
    }
    if (options.cwd) {
      clauses.push('cwd = ?');
      values.push(options.cwd);
    }
    if (options.status) {
      clauses.push('status = ?');
      values.push(options.status);
    }
    if (options.before) {
      clauses.push('updated_at < ?');
      values.push(options.before);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    values.push(limit);
    const rows = this.db
      .prepare(`SELECT * FROM tasks ${where} ORDER BY updated_at DESC LIMIT ?`)
      .all(...values) as Row[];
    return rows.map(taskFromRow);
  }

  runningTasksForDevice(deviceId: string): TaskRecord[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM tasks WHERE device_id = ? AND status = 'running' ORDER BY updated_at DESC",
      )
      .all(deviceId) as Row[];
    return rows.map(taskFromRow);
  }

  taskCounts(): TaskCounts {
    const rows = this.db
      .prepare('SELECT status, COUNT(*) AS n FROM tasks GROUP BY status')
      .all() as Row[];
    const counts: TaskCounts = {
      running: 0,
      queued: 0,
      success: 0,
      failed: 0,
      cancelled: 0,
      timeout: 0,
      lost: 0,
    };
    for (const row of rows) {
      const status = String(row['status']) as keyof TaskCounts;
      if (status in counts) counts[status] = Number(row['n']);
    }
    const queued = this.db
      .prepare("SELECT COUNT(*) AS n FROM tasks WHERE status = 'running' AND phase = 'queued'")
      .get() as Row | undefined;
    counts.queued = Number(queued?.['n'] ?? 0);
    const lost = this.db.prepare('SELECT COUNT(*) AS n FROM tasks WHERE lost = 1').get() as
      | Row
      | undefined;
    counts.lost = Number(lost?.['n'] ?? 0);
    return counts;
  }

  tasksSilentSince(thresholdIso: string): TaskRecord[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM tasks WHERE status = 'running' AND lost = 0 AND last_event_at < ?",
      )
      .all(thresholdIso) as Row[];
    return rows.map(taskFromRow);
  }

  /* --------------------------------- events --------------------------------- */

  /**
   * 插入任务事件。带 eventSeq 的事件由唯一索引保证幂等；
   * 返回 null 表示重复事件已忽略。
   */
  insertEvent(event: {
    taskId: string;
    deviceId: string;
    eventSeq: number | null;
    type: string;
    at: string;
    payload: unknown;
  }): number | null {
    try {
      const result = this.db
        .prepare(
          `INSERT INTO task_events (task_id, device_id, event_seq, type, at, payload)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(
          event.taskId,
          event.deviceId,
          event.eventSeq,
          event.type,
          event.at,
          JSON.stringify(event.payload),
        );
      return Number(result.lastInsertRowid);
    } catch (error) {
      const message = (error as Error).message;
      if (message.includes('UNIQUE constraint failed')) return null;
      throw error;
    }
  }

  listEvents(taskId: string, afterId = 0, limit = 500): TaskEventRecord[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM task_events WHERE task_id = ? AND id > ? ORDER BY id ASC LIMIT ?',
      )
      .all(taskId, afterId, Math.min(Math.max(limit, 1), 2000)) as Row[];
    return rows.map(eventFromRow);
  }

  /** 最新 limit 条事件（仍按 id 升序返回），用于打开任务详情。 */
  listRecentEvents(taskId: string, limit = 2000): TaskEventRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM task_events WHERE task_id = ? ORDER BY id DESC LIMIT ?')
      .all(taskId, Math.min(Math.max(limit, 1), 5000)) as Row[];
    return rows.reverse().map(eventFromRow);
  }

  lastEventId(taskId: string): number {
    const row = this.db
      .prepare('SELECT MAX(id) AS id FROM task_events WHERE task_id = ?')
      .get(taskId) as Row | undefined;
    return Number(row?.['id'] ?? 0);
  }

  pruneEvents(taskId: string, maxEvents: number): number {
    const countRow = this.db
      .prepare('SELECT COUNT(*) AS n FROM task_events WHERE task_id = ?')
      .get(taskId) as Row | undefined;
    const count = Number(countRow?.['n'] ?? 0);
    if (count <= maxEvents) return 0;
    const excess = count - maxEvents;
    const result = this.db
      .prepare(
        `DELETE FROM task_events WHERE id IN (
           SELECT id FROM task_events WHERE task_id = ? ORDER BY id ASC LIMIT ?
         )`,
      )
      .run(taskId, excess);
    return Number(result.changes);
  }

  /* ------------------------------- capacity -------------------------------- */

  insertCapacitySample(deviceId: string, sample: CapacitySample): void {
    this.db
      .prepare(
        `INSERT INTO capacity_samples (device_id, at, running, queued, max_tasks, max_queued)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        deviceId,
        sample.at,
        sample.running,
        sample.queued,
        sample.maxTasks,
        sample.maxQueued,
      );
  }

  capacitySamples(deviceId: string, limit = 60): CapacitySample[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM capacity_samples WHERE device_id = ? ORDER BY id DESC LIMIT ?',
      )
      .all(deviceId, Math.min(Math.max(limit, 1), 500)) as Row[];
    return rows.reverse().map((row) => ({
      at: String(row['at']),
      running: Number(row['running']),
      queued: Number(row['queued']),
      maxTasks: Number(row['max_tasks']),
      maxQueued: Number(row['max_queued']),
    }));
  }

  /* ------------------------------ interactions ----------------------------- */

  saveInteraction(interaction: InteractionRecord): void {
    this.db
      .prepare(
        `INSERT INTO interactions (
          request_id, task_id, device_id, kind, state, request_state, response_status,
          error_code, result_seq, turn_id, expires_at, payload, response_id, result,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(request_id) DO UPDATE SET
          state = excluded.state,
          request_state = excluded.request_state,
          response_status = excluded.response_status,
          error_code = excluded.error_code,
          result_seq = excluded.result_seq,
          expires_at = excluded.expires_at,
          payload = excluded.payload,
          response_id = excluded.response_id,
          result = excluded.result,
          updated_at = excluded.updated_at`,
      )
      .run(
        interaction.requestId,
        interaction.taskId,
        interaction.deviceId,
        interaction.kind,
        interaction.state,
        interaction.requestState,
        interaction.responseStatus,
        interaction.errorCode,
        interaction.resultSeq,
        interaction.turnId,
        interaction.expiresAt,
        JSON.stringify(interaction.payload),
        interaction.responseId,
        interaction.result ? JSON.stringify(interaction.result) : null,
        interaction.createdAt,
        interaction.updatedAt,
      );
  }

  getInteraction(taskId: string, requestId: string): InteractionRecord | null {
    const row = this.db
      .prepare('SELECT * FROM interactions WHERE task_id = ? AND request_id = ?')
      .get(taskId, requestId) as Row | undefined;
    return row ? interactionFromRow(row) : null;
  }

  listInteractions(taskId: string): InteractionRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM interactions WHERE task_id = ? ORDER BY updated_at DESC')
      .all(taskId) as Row[];
    return rows.map(interactionFromRow);
  }

  /* ----------------------------- capabilities ------------------------------ */

  getDeviceCapability(deviceId: string): DeviceCapabilityRecord | null {
    const row = this.db
      .prepare('SELECT * FROM device_capabilities WHERE device_id = ?')
      .get(deviceId) as Row | undefined;
    return row ? capabilityFromRow(row) : null;
  }

  listDeviceCapabilities(): DeviceCapabilityRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM device_capabilities ORDER BY updated_at DESC')
      .all() as Row[];
    return rows.map(capabilityFromRow);
  }

  saveDeviceCapability(record: DeviceCapabilityRecord): void {
    this.db
      .prepare(
        `INSERT INTO device_capabilities (
          device_id, release, commit_sha, ref, version, targets, status,
          installed_at, last_deploy_task_id, last_error, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(device_id) DO UPDATE SET
          release = excluded.release,
          commit_sha = excluded.commit_sha,
          ref = excluded.ref,
          version = excluded.version,
          targets = excluded.targets,
          status = excluded.status,
          installed_at = excluded.installed_at,
          last_deploy_task_id = excluded.last_deploy_task_id,
          last_error = excluded.last_error,
          updated_at = excluded.updated_at`,
      )
      .run(
        record.deviceId,
        record.release,
        record.commit,
        record.ref,
        record.version,
        JSON.stringify(record.targets),
        record.status,
        record.installedAt,
        record.lastDeployTaskId,
        record.lastError,
        record.updatedAt,
      );
  }

  /* -------------------------------- projects ------------------------------- */

  saveProject(project: ProjectRecord): void {
    this.db
      .prepare(
        `INSERT INTO projects (
          id, name, device_id, cwd, default_agent, description, source,
          last_seen_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          device_id = excluded.device_id,
          cwd = excluded.cwd,
          default_agent = excluded.default_agent,
          description = excluded.description,
          source = excluded.source,
          last_seen_at = excluded.last_seen_at,
          updated_at = excluded.updated_at`,
      )
      .run(
        project.id,
        project.name,
        project.deviceId,
        project.cwd,
        project.defaultAgent,
        project.description,
        project.source,
        project.lastSeenAt,
        project.createdAt,
        project.updatedAt,
      );
  }

  getProject(id: string): ProjectRecord | null {
    const row = this.db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as
      | Row
      | undefined;
    return row ? projectFromRow(row) : null;
  }

  findProject(deviceId: string, cwd: string): ProjectRecord | null {
    const row = this.db
      .prepare('SELECT * FROM projects WHERE device_id = ? AND cwd = ?')
      .get(deviceId, cwd) as Row | undefined;
    return row ? projectFromRow(row) : null;
  }

  listProjects(deviceId?: string): ProjectRecord[] {
    const rows = deviceId
      ? (this.db
          .prepare('SELECT * FROM projects WHERE device_id = ? ORDER BY updated_at DESC')
          .all(deviceId) as Row[])
      : (this.db.prepare('SELECT * FROM projects ORDER BY updated_at DESC').all() as Row[]);
    return rows.map(projectFromRow);
  }

  deleteProject(id: string): boolean {
    return Number(this.db.prepare('DELETE FROM projects WHERE id = ?').run(id).changes) > 0;
  }

  /* ----------------------------- project candidates ------------------------ */

  clearProjectCandidates(deviceId: string): void {
    this.db
      .prepare('DELETE FROM project_candidates WHERE device_id = ? AND imported = 0')
      .run(deviceId);
  }

  /** 扫描结果全量重建候选时使用：连已导入标记一起清掉，避免重复行。 */
  deleteProjectCandidates(deviceId: string): void {
    this.db.prepare('DELETE FROM project_candidates WHERE device_id = ?').run(deviceId);
  }

  insertProjectCandidate(candidate: {
    deviceId: string;
    taskId: string | null;
    path: string;
    name: string;
    agents: Array<{ kind: string; lastUsedAt?: string }>;
    confidence: string | null;
    exists: boolean;
    lastUsedAt: string | null;
    createdAt: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO project_candidates (
          device_id, task_id, path, name, agents, confidence, exists_flag,
          last_used_at, imported, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
      )
      .run(
        candidate.deviceId,
        candidate.taskId,
        candidate.path,
        candidate.name,
        JSON.stringify(candidate.agents),
        candidate.confidence,
        candidate.exists ? 1 : 0,
        candidate.lastUsedAt,
        candidate.createdAt,
      );
  }

  listProjectCandidates(deviceId: string, limit = 300): ProjectCandidateRecord[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM project_candidates WHERE device_id = ? ORDER BY exists_flag DESC, last_used_at DESC, id DESC LIMIT ?',
      )
      .all(deviceId, Math.min(Math.max(limit, 1), 1000)) as Row[];
    return rows.map(candidateFromRow);
  }

  markProjectCandidatesImported(deviceId: string, paths: string[]): void {
    if (paths.length === 0) return;
    const statement = this.db.prepare(
      'UPDATE project_candidates SET imported = 1 WHERE device_id = ? AND path = ?',
    );
    for (const path of paths) statement.run(deviceId, path);
  }

  /* ------------------------------ idempotency ------------------------------ */

  getIdempotency(key: string): string | null {
    const row = this.db
      .prepare('SELECT task_id FROM idempotency_keys WHERE key = ?')
      .get(key) as Row | undefined;
    return row ? String(row['task_id']) : null;
  }

  putIdempotency(key: string, taskId: string): void {
    this.db
      .prepare(
        'INSERT OR IGNORE INTO idempotency_keys (key, task_id, created_at) VALUES (?, ?, ?)',
      )
      .run(key, taskId, nowIso());
  }

  /* -------------------------------- retention ------------------------------- */

  pruneOldData(): void {
    const capacityCutoff = new Date(Date.now() - 7 * 24 * 60 * 60_000).toISOString();
    this.db
      .prepare('DELETE FROM capacity_samples WHERE at < ?')
      .run(capacityCutoff);
    const connectionCutoff = new Date(Date.now() - 30 * 24 * 60 * 60_000).toISOString();
    this.db
      .prepare('DELETE FROM connections WHERE connected_at < ? AND disconnected_at IS NOT NULL')
      .run(connectionCutoff);
    const now = Date.now();
    this.db.prepare('DELETE FROM auth_codes WHERE expires_at < ?').run(now - 60_000);
    this.db
      .prepare("DELETE FROM device_codes WHERE expires_at < ? AND status != 'pending'")
      .run(now - 60_000);
  }
}

function taskToSqlValues(task: TaskRecord): SQLInputValue[] {
  return [
    task.taskId,
    task.deviceId,
    task.agentType,
    task.cwd,
    task.prompt,
    JSON.stringify(task.args),
    task.status,
    task.phase,
    task.queuePosition,
    task.exitCode,
    task.error,
    task.errorCode,
    task.stopReason,
    task.permissionMode,
    task.sessionMode,
    task.result,
    task.diff,
    JSON.stringify(task.changedFiles),
    task.diffTruncated ? 1 : 0,
    task.feedIncomplete ? 1 : 0,
    task.requestedBy,
    task.purpose,
    task.source,
    task.createdAt,
    task.updatedAt,
    task.lastEventAt,
    task.lastEventSeq,
    task.pendingAck ? 1 : 0,
    task.lost ? 1 : 0,
    task.interactionId,
    task.taskKind,
    JSON.stringify(task.metadata),
  ];
}
