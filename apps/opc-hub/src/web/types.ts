export interface ExecutionMode {
  mode: 'headless' | 'acp-stdio';
  permissionModes: string[];
  interactionKinds: string[];
  feedKinds: string[];
  continuation: 'native-session' | 'resume-session' | 'replay-session' | 'single-turn';
}

export interface Agent {
  kind: string;
  display: string;
  version?: string;
  status: 'not_installed' | 'installed_no_cred' | 'ready';
  path?: string;
  credentialSource?: string;
  capability: string;
  installedButBroken?: boolean;
  steps?: boolean;
  logo?: string;
  executionModes?: ExecutionMode[];
}

export interface Capacity {
  running?: number;
  queued?: number;
  maxTasks: number;
  maxQueued: number;
}

export interface ExecutionCapability {
  permissionPolicy: 'default' | 'allow-full' | 'full';
  externalSandbox: boolean;
  interactionEnabled: boolean;
  interactionTimeoutMs: number;
  maxInteractionsPerTask: number;
  approvalLedgerEnabled?: boolean;
}

export interface Device {
  deviceId: string;
  owner: string;
  hostname: string;
  platform: string;
  cliVersion: string;
  capabilities: string[];
  plugins: Array<{ id: string; version: number; methods: string[] }>;
  capacity: Capacity | null;
  execution: ExecutionCapability | null;
  agents: Agent[];
  scannedAt: string | null;
  boundAt: string;
  lastSeenAt: string;
  lastConnectedAt: string | null;
  lastDisconnectedAt: string | null;
  helloAt: string | null;
  online: boolean;
  stale: boolean;
}

export interface Task {
  taskId: string;
  deviceId: string;
  agentType: string;
  cwd: string;
  prompt: string | null;
  args: string[];
  status: string;
  phase: string | null;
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
  source: string;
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

export interface TaskEvent {
  id: number;
  taskId: string;
  deviceId: string;
  eventSeq: number | null;
  type: string;
  at: string;
  payload: unknown;
}

export interface Interaction {
  requestId: string;
  taskId: string;
  deviceId: string;
  kind: string;
  state: string;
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

export interface InteractionResponseInput {
  state: 'accepted' | 'declined' | 'cancelled';
  payload?: Record<string, unknown>;
  responseId?: string;
  respondedBy?: string;
}

export interface Connection {
  id: string;
  deviceId: string;
  connectedAt: string;
  disconnectedAt: string | null;
  remoteAddr: string | null;
  closeCode: number | null;
  closeReason: string | null;
}

export interface CapacitySample {
  at: string;
  running: number;
  queued: number;
  maxTasks: number;
  maxQueued: number;
}

export interface Overview {
  generatedAt: string;
  version: string;
  uptimeSec: number;
  devices: { total: number; online: number; stale: number };
  projects: { total: number; online: number };
  tasks: {
    running: number;
    queued: number;
    success: number;
    failed: number;
    cancelled: number;
    timeout: number;
    lost: number;
  };
  capacity: { running: number; queued: number; maxTasks: number; maxQueued: number };
  agents: { ready: number; total: number };
  wsConnections: number;
}

export interface TaskDetail {
  task: Task;
  events: TaskEvent[];
  interactions: Interaction[];
  lastEventId: number;
}

export interface DeviceDetail {
  device: Device;
  connections: Connection[];
  capacitySamples: CapacitySample[];
  tasks: Task[];
  capability: DeviceCapability;
  projectCandidates: ProjectCandidate[];
  projects: Project[];
  maintenance: MaintenanceRequest[];
}

export interface MaintenanceRequest {
  id: string;
  deviceId: string;
  plugin: string;
  pluginVersion: number;
  method: string;
  params: Record<string, unknown>;
  status: 'awaiting_approval' | 'pending' | 'success' | 'failed' | 'timeout' | 'cancelled';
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

export interface DeviceCapability {
  deviceId: string;
  release: string | null;
  commit: string | null;
  ref: string | null;
  version: string | null;
  targets: { cli?: boolean; assistants?: string[] | Record<string, unknown> };
  status: 'missing' | 'installing' | 'installed' | 'outdated' | 'failed';
  installedAt: string | null;
  lastDeployTaskId: string | null;
  lastError: string | null;
  updatedAt: string;
}

export interface Project {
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

export interface ProjectProfileReport {
  project: string;
  profile: string | null;
  confidence: number;
  detected: Record<string, unknown>;
  recommended: {
    profile: string;
    capabilities: string[];
    optionalCapabilities: string[];
  };
  overrides: {
    profile?: string;
    include: string[];
    exclude: string[];
    locale?: string;
  } | null;
  reasons: string[];
}

export interface ProjectCapabilityStatus {
  ok?: boolean;
  installed?: Record<string, unknown> | null;
  problems?: string[];
  [key: string]: unknown;
}

export interface ProjectDetail {
  project: Project;
  device: Device | null;
  tasks: Task[];
}

export interface ProjectCandidate {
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

export interface CapabilityConfig {
  capability: {
    repoUrl: string;
    ref: string;
    commit: string;
    configured: boolean;
  };
}

export interface TaskListResponse {
  tasks: Task[];
  nextCursor: string | null;
}

export interface DispatchInput {
  deviceId: string;
  agentType: string;
  cwd: string;
  prompt?: string;
  args?: string[];
  timeoutMs?: number;
  allowInteractive?: boolean;
  captureDiff?: boolean;
  sessionMode?: 'task' | 'conversation';
  permissionMode?: 'default' | 'full';
  requestedBy?: string;
  purpose?: string;
}
