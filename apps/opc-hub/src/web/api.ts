import type {
  CapabilityConfig,
  Device,
  DeviceDetail,
  DispatchInput,
  InteractionResponseInput,
  MaintenanceRequest,
  Overview,
  Project,
  ProjectCandidate,
  ProjectCapabilityStatus,
  ProjectDetail,
  ProjectProfileReport,
  Task,
  TaskDetail,
  TaskEvent,
  TaskListResponse,
} from './types.js';

const TOKEN_KEY = 'opc_admin_token';

export class UnauthorizedError extends Error {
  constructor() {
    super('需要管理令牌');
    this.name = 'UnauthorizedError';
  }
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export function getToken(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) ?? '';
  } catch {
    return '';
  }
}

export function setToken(token: string): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* localStorage 不可用时忽略 */
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const token = getToken();
  if (token) headers.set('authorization', `Bearer ${token}`);
  if (init.body !== undefined && !headers.has('content-type')) {
    headers.set('content-type', 'application/json');
  }
  const response = await fetch(path, { ...init, headers });
  if (response.status === 401) throw new UnauthorizedError();
  if (!response.ok) {
    let code = `http_${response.status}`;
    let message = response.statusText || '请求失败';
    try {
      const body = (await response.json()) as { code?: unknown; message?: unknown };
      if (typeof body.code === 'string') code = body.code;
      if (typeof body.message === 'string') message = body.message;
    } catch {
      /* 非 JSON 错误体 */
    }
    throw new ApiError(response.status, code, message);
  }
  return (await response.json()) as T;
}

export const api = {
  overview: () => request<Overview>('/api/overview'),
  devices: () => request<{ devices: Device[] }>('/api/devices'),
  device: (id: string) => request<DeviceDetail>(`/api/devices/${encodeURIComponent(id)}`),
  scan: (id: string) =>
    request<{ ok: boolean; requestId: string }>(
      `/api/devices/${encodeURIComponent(id)}/scan`,
      { method: 'POST', body: '{}' },
    ),
  ping: (id: string) =>
    request<{ ok: boolean }>(`/api/devices/${encodeURIComponent(id)}/ping`, {
      method: 'POST',
      body: '{}',
    }),
  tasks: (query = '') => request<TaskListResponse>(`/api/tasks${query}`),
  task: (id: string) => request<TaskDetail>(`/api/tasks/${encodeURIComponent(id)}`),
  taskEvents: (id: string, afterId: number) =>
    request<{ events: TaskEvent[]; lastEventId: number }>(
      `/api/tasks/${encodeURIComponent(id)}/events?afterId=${afterId}`,
    ),
  createTask: (input: DispatchInput) =>
    request<Task>('/api/tasks', { method: 'POST', body: JSON.stringify(input) }),
  cancelTask: (id: string) =>
    request<{ task: Task; alreadySettled: boolean }>(
      `/api/tasks/${encodeURIComponent(id)}/cancel`,
      { method: 'POST', body: '{}' },
    ),
  respondInteraction: (taskId: string, requestId: string, input: InteractionResponseInput) =>
    request<{ ok: boolean; responseId: string }>(
      `/api/tasks/${encodeURIComponent(taskId)}/interactions/${encodeURIComponent(requestId)}/respond`,
      { method: 'POST', body: JSON.stringify(input) },
    ),
  syncTask: (id: string) =>
    request<{ ok: boolean; requestId: string }>(`/api/tasks/${encodeURIComponent(id)}/sync`, {
      method: 'POST',
      body: '{}',
    }),
  config: () => request<CapabilityConfig>('/api/config'),
  maintenance: (deviceId: string) =>
    request<{ requests: MaintenanceRequest[] }>(
      `/api/devices/${encodeURIComponent(deviceId)}/maintenance`,
    ),
  startMaintenance: (
    deviceId: string,
    input: {
      method: string;
      params?: Record<string, unknown>;
      timeoutMs?: number;
      purpose?: string;
      confirm?: boolean;
    },
  ) =>
    request<{ request: MaintenanceRequest }>(
      `/api/devices/${encodeURIComponent(deviceId)}/maintenance`,
      { method: 'POST', body: JSON.stringify(input) },
    ),
  approveMaintenance: (id: string) =>
    request<{ request: MaintenanceRequest }>(
      `/api/maintenance/${encodeURIComponent(id)}/approve`,
      { method: 'POST', body: '{}' },
    ),
  rejectMaintenance: (id: string, reason?: string) =>
    request<{ request: MaintenanceRequest }>(
      `/api/maintenance/${encodeURIComponent(id)}/reject`,
      { method: 'POST', body: JSON.stringify(reason ? { reason } : {}) },
    ),
  retryMaintenance: (id: string) =>
    request<{ request: MaintenanceRequest }>(
      `/api/maintenance/${encodeURIComponent(id)}/retry`,
      { method: 'POST', body: '{}' },
    ),
  projectCandidates: (deviceId: string) =>
    request<{ candidates: ProjectCandidate[] }>(
      `/api/devices/${encodeURIComponent(deviceId)}/project-candidates`,
    ),
  projects: () => request<{ projects: Project[] }>('/api/projects'),
  projectDetail: (id: string) =>
    request<ProjectDetail>(`/api/projects/${encodeURIComponent(id)}/detail`),
  projectProfile: (id: string) =>
    request<{ project: Project; profile: ProjectProfileReport }>(
      `/api/projects/${encodeURIComponent(id)}/profile`,
    ),
  projectCapabilities: (id: string) =>
    request<{ project: Project; status: ProjectCapabilityStatus }>(
      `/api/projects/${encodeURIComponent(id)}/capabilities`,
    ),
  installProjectCapabilities: (
    id: string,
    input: {
      ref?: string;
      commit?: string;
      profile?: string;
      capabilities?: string[];
      locale?: 'zh-cn' | 'en';
      targets?: string;
    },
  ) =>
    request<{ request: MaintenanceRequest }>(
      `/api/projects/${encodeURIComponent(id)}/capabilities/install`,
      { method: 'POST', body: JSON.stringify(input) },
    ),
  createProject: (input: {
    deviceId: string;
    cwd: string;
    name?: string;
    defaultAgent?: string;
    description?: string;
  }) =>
    request<Project>('/api/projects', { method: 'POST', body: JSON.stringify(input) }),
  updateProject: (id: string, input: Record<string, unknown>) =>
    request<Project>(`/api/projects/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),
  deleteProject: (id: string) =>
    request<{ ok: boolean }>(`/api/projects/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  importProjects: (deviceId: string, paths: string[]) =>
    request<{ created: Project[]; skipped: Array<{ path: string; reason: string }> }>(
      '/api/projects/import',
      { method: 'POST', body: JSON.stringify({ deviceId, paths }) },
    ),
};

export function eventsUrl(): string {
  const token = getToken();
  return token ? `/api/events?token=${encodeURIComponent(token)}` : '/api/events';
}
