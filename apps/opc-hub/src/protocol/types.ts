/**
 * Wire 类型：与 agent-bridge 协议 1.0 对齐。
 *
 * 只声明本平台会消费/发送的字段；新增可选字段不需要改这里（运行时按 unknown 宽容）。
 * 权威定义：agent-bridge/contracts/asyncapi-3.0.yaml 与 src/protocol.ts。
 */

export const PROTOCOL_VERSION = 1 as const;
export const DEVICE_ID_PATTERN = /^bd_(?:[0-9a-f]{32}|[0-9a-f]{12})$/;

export type TaskStatus = 'running' | 'success' | 'failed' | 'cancelled' | 'timeout';
export type TaskPhase = 'queued' | 'running' | 'waiting_interaction' | 'waiting_user';
export type PermissionMode = 'default' | 'full';
export type ContinuationKind =
  | 'native-session'
  | 'resume-session'
  | 'replay-session'
  | 'single-turn';

export interface ExecutionModeCapability {
  mode: 'headless' | 'acp-stdio';
  permissionModes: PermissionMode[];
  interactionKinds: Array<'permission' | 'form' | 'auth-url'>;
  feedKinds: Array<'messages' | 'steps' | 'artifacts'>;
  continuation: ContinuationKind;
}

export interface AgentListItem {
  kind: string;
  display: string;
  version?: string;
  status: 'not_installed' | 'installed_no_cred' | 'ready';
  path?: string;
  credentialSource?: string;
  capability: 'non_interactive' | 'interactive_only';
  installedButBroken?: boolean;
  steps?: boolean;
  logo?: string;
  executionModes?: ExecutionModeCapability[];
}

export interface Capacity {
  maxTasks: number;
  maxQueued: number;
  running?: number;
  queued?: number;
}

export interface ExecutionCapability {
  permissionPolicy: 'default' | 'allow-full' | 'full';
  externalSandbox: boolean;
  interactionEnabled: boolean;
  interactionTimeoutMs: number;
  maxInteractionsPerTask: number;
  approvalLedgerEnabled?: boolean;
}

export interface PluginDescriptor {
  id: string;
  version: number;
  methods: string[];
}

export interface HelloMessage {
  type: 'hello';
  protocolVersion: number;
  deviceId: string;
  cliVersion: string;
  platform: string;
  hostname: string;
  capabilities?: string[];
  plugins?: PluginDescriptor[];
  capacity?: Capacity;
  execution?: ExecutionCapability;
}

export interface TaskStatusMessage {
  type: 'task_status';
  taskId: string;
  status: TaskStatus;
  exitCode?: number;
  error?: string;
  errorCode?: string;
  phase?: TaskPhase;
  queuePosition?: number;
  turnId?: string;
  eventSeq?: number;
  permissionMode?: PermissionMode;
  interactionId?: string;
  stopReason?: 'end_turn' | 'max_tokens' | 'max_turn_requests' | 'refusal' | 'cancelled';
  feedIncomplete?: boolean;
  diff?: string;
  changedFiles?: string[];
  diffTruncated?: boolean;
  result?: string;
  requestedBy?: string;
}

export interface TaskLogMessage {
  type: 'task_log';
  taskId: string;
  stream: 'stdout' | 'stderr';
  data: string;
  isAnsi: boolean;
  turnId?: string;
  eventSeq?: number;
}

export interface TaskStepMessage {
  type: 'task_step';
  taskId: string;
  seq: number;
  action: string;
  label?: string;
  state: 'started' | 'finished';
  ok?: boolean;
  ref?: string;
  at: string;
  turnId?: string;
  eventSeq?: number;
  toolCall?: Record<string, unknown>;
}

export interface TaskMessageMessage {
  type: 'task_message';
  taskId: string;
  messageId: string;
  role: 'user' | 'agent' | 'system';
  state: 'delta' | 'complete';
  text: string;
  turnId?: string;
  eventSeq?: number;
  at: string;
}

export interface TaskArtifactMessage {
  type: 'task_artifact';
  taskId: string;
  artifactId: string;
  name: string;
  mimeType: string;
  size: number;
  sha256?: string;
  kind: string;
  source?: 'agent' | 'platform';
  contentUnavailableReason?: string;
  eventSeq?: number;
}

export interface TaskSnapshotMessage {
  type: 'task_snapshot';
  taskId: string;
  requestId?: string;
  found: boolean;
  session?: Record<string, unknown>;
  turns?: Array<Record<string, unknown>>;
  events?: Array<Record<string, unknown>>;
  oldestEventSeq?: number;
  latestEventSeq?: number;
  hasMoreBefore?: boolean;
  prunedThrough?: number;
  partialMessages?: Array<Record<string, unknown>>;
  pendingInteraction?: Record<string, unknown>;
  interactionResults?: Array<Record<string, unknown>>;
  eventWindow?: Record<string, unknown>;
  errorCode?: string;
}

export interface TaskInteractionRequestMessage {
  type: 'task_interaction_request';
  taskId: string;
  requestId: string;
  turnId?: string;
  kind: 'permission' | 'form' | 'auth-url';
  payload: Record<string, unknown>;
  expiresAt?: string;
  eventSeq?: number;
}

export interface TaskInteractionResultMessage {
  type: 'task_interaction_result';
  taskId: string;
  requestId: string;
  state: 'accepted' | 'declined' | 'cancelled' | 'expired' | 'failed';
  requestState: 'pending' | 'submitting' | 'resolved' | 'failed' | 'expired' | 'cancelled';
  responseStatus?: 'accepted' | 'duplicate' | 'invalid' | 'late';
  responseId?: string;
  resultSeq: number;
  resolution?: Record<string, unknown>;
  resultPayload?: Record<string, unknown>;
  errorCode?: string;
  at: string;
}

export interface CapabilityUpdateMessage {
  type: 'capacity_update';
  running: number;
  queued: number;
  maxTasks: number;
  maxQueued: number;
}

export interface AgentListMessage {
  type: 'agent_list';
  agents: AgentListItem[];
  scannedAt: string;
}

export interface ScanProgressMessage {
  type: 'scan_progress';
  requestId?: string;
  items: AgentListItem[];
  scannedAt: string;
  done: boolean;
}

export interface ScanResultMessage {
  type: 'scan_result';
  requestId?: string;
  agents: AgentListItem[];
  scannedAt: string;
}

export interface MessageAckMessage {
  type: 'message_ack';
  taskId: string;
  messageId: string;
  turnId?: string;
  eventSeq?: number;
  delivery: 'queued' | 'duplicate' | 'rejected';
  errorCode?: string;
  at: string;
}

export interface SessionAckMessage {
  type: 'session_ack';
  taskId: string;
  operationId: string;
  action: 'close_session' | 'cancel_turn';
  ok: boolean;
  status?: string;
  errorCode?: string;
  at: string;
}

export interface ArtifactMessage {
  type: string;
  taskId?: string;
  artifactId?: string;
  transferId?: string;
  [key: string]: unknown;
}

export interface PingMessage {
  type: 'ping';
  at?: number;
}

export interface PongMessage {
  type: 'pong';
  at: number;
}

export interface PluginResultMessage {
  type: 'plugin_result';
  plugin: string;
  pluginVersion: number;
  pluginMethod: string;
  requestId: string;
  ok: boolean;
  result?: unknown;
  error?: {
    code: string;
    message: string;
    retryable?: boolean;
  };
}

export type UpstreamMessage =
  | HelloMessage
  | PluginResultMessage
  | AgentListMessage
  | ScanProgressMessage
  | ScanResultMessage
  | TaskLogMessage
  | TaskStatusMessage
  | TaskStepMessage
  | TaskMessageMessage
  | TaskArtifactMessage
  | TaskSnapshotMessage
  | TaskInteractionRequestMessage
  | TaskInteractionResultMessage
  | CapabilityUpdateMessage
  | MessageAckMessage
  | SessionAckMessage
  | ArtifactMessage
  | PongMessage
  | { type: string; [key: string]: unknown };

/* --------------------------- downstream (platform → bridge) --------------------------- */

export interface ServiceIdentity {
  requestedBy?: string;
  purpose?: string;
  serviceToken?: string;
}

export interface RunTaskCommand extends ServiceIdentity {
  type: 'run_task';
  taskId: string;
  agentType: string;
  cwd: string;
  args: string[];
  prompt?: string;
  timeoutMs?: number;
  allowInteractive?: boolean;
  captureDiff?: boolean;
  sessionMode?: 'task' | 'conversation';
  permissionMode?: PermissionMode;
}

export interface CancelTaskCommand extends ServiceIdentity {
  type: 'cancel_task';
  taskId: string;
}

export interface GetTaskCommand extends ServiceIdentity {
  type: 'get_task';
  taskId: string;
  requestId?: string;
  afterEventSeq?: number;
  beforeEventSeq?: number;
  limit?: number;
}

export interface ScanCommand {
  type: 'scan';
  requestId?: string;
}

export interface PluginCommand extends ServiceIdentity {
  type: 'plugin';
  plugin: string;
  pluginVersion: number;
  pluginMethod: string;
  requestId: string;
  params?: Record<string, unknown>;
  timeoutMs?: number;
}

export interface CloseSessionCommand extends ServiceIdentity {
  type: 'close_session';
  taskId: string;
  operationId: string;
}

export interface CancelTurnCommand extends ServiceIdentity {
  type: 'cancel_turn';
  taskId: string;
  turnId: string;
  operationId: string;
}

export interface SendMessageCommand extends ServiceIdentity {
  type: 'send_message';
  taskId: string;
  messageId: string;
  mode?: 'queue' | 'steer';
  parts: Array<{ kind: 'text'; text: string }>;
  respondedBy?: string;
}

export interface TaskInteractionResponseCommand extends ServiceIdentity {
  type: 'task_interaction_response';
  taskId: string;
  requestId: string;
  responseId: string;
  state: 'accepted' | 'declined' | 'cancelled';
  payload?: Record<string, unknown>;
  respondedBy?: string;
}

export type DownstreamMessage =
  | RunTaskCommand
  | CancelTaskCommand
  | GetTaskCommand
  | ScanCommand
  | PluginCommand
  | PingMessage
  | CloseSessionCommand
  | CancelTurnCommand
  | SendMessageCommand
  | TaskInteractionResponseCommand;
