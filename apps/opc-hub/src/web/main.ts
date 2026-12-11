import { ApiError, UnauthorizedError, api, eventsUrl, getToken, setToken } from './api.js';
import { badge, clear, h, svg, toastElement } from './dom.js';
import { errorHint } from './error-codes.js';
import {
  findSecretField,
  formFields,
  permissionOptions,
  validateFormContent,
  type FormField,
} from './interaction.js';
import {
  clock,
  dateTime,
  deviceState,
  duration,
  platformLabel,
  relative,
  shortId,
  statusView,
  stripAnsi,
  uptime,
} from './format.js';
import type {
  Agent,
  CapabilityConfig,
  Capacity,
  CapacitySample,
  Device,
  DeviceCapability,
  DeviceDetail,
  DispatchInput,
  Interaction,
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
} from './types.js';

function required<T extends Element>(selector: string): T {
  const node = document.querySelector<T>(selector);
  if (!node) throw new Error(`页面结构不完整：${selector}`);
  return node;
}

const content = required<HTMLElement>('#content');
const deviceList = required<HTMLElement>('#device-list');
const deviceCount = required<HTMLElement>('#device-count');
const topStats = required<HTMLElement>('#top-stats');
const sseStatus = required<HTMLElement>('#sse-status');
const authBanner = required<HTMLElement>('#auth-banner');
const authForm = required<HTMLFormElement>('#auth-form');
const authToken = required<HTMLInputElement>('#auth-token');
const authHint = required<HTMLElement>('#auth-hint');
const refreshButton = required<HTMLButtonElement>('#refresh-button');
const toastRoot = required<HTMLElement>('#toast');
const modalRoot = required<HTMLElement>('#modal-root');

interface AppState {
  overview: Overview | null;
  devices: Device[];
  sse: 'connecting' | 'live' | 'offline';
  taskView: TaskView | null;
  deviceRequestSeq: number;
  taskRequestSeq: number;
  capabilityConfig: CapabilityConfig | null;
}

interface TaskView {
  detail: TaskDetail;
  lastEventId: number;
  logs: HTMLElement;
  steps: HTMLElement;
  messages: HTMLElement;
  result: HTMLElement;
  interactions: HTMLElement;
  autoscroll: boolean;
  logLines: number;
  /** 已提交但尚未收到 bridge result 的交互；requestId → 幂等 responseId */
  submissions: Map<string, { responseId: string; state: 'accepted' | 'declined' | 'cancelled' }>;
  /** 本地提交/校验错误；bridge result 到达后清空 */
  interactionErrors: Map<string, string>;
}

const state: AppState = {
  overview: null,
  devices: [],
  sse: 'connecting',
  taskView: null,
  deviceRequestSeq: 0,
  taskRequestSeq: 0,
  capabilityConfig: null,
};

let source: EventSource | null = null;
let deviceRefreshTimer: number | null = null;
let overviewRefreshTimer: number | null = null;

/* --------------------------------- boot --------------------------------- */

function boot(): void {
  const url = new URL(window.location.href);
  const tokenFromUrl = url.searchParams.get('token');
  if (tokenFromUrl) {
    setToken(tokenFromUrl);
    url.searchParams.delete('token');
    window.history.replaceState(null, '', `${url.pathname}${url.hash}`);
  }

  authForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const token = authToken.value.trim();
    if (!token) {
      showAuthBanner('请输入服务端配置的 ADMIN_TOKEN。');
      return;
    }
    setToken(token);
    void (async () => {
      try {
        await api.overview();
        authBanner.hidden = true;
        await refreshAll(true);
        connectSse();
      } catch (error) {
        if (error instanceof UnauthorizedError) {
          showAuthBanner('令牌不正确，请检查服务端的 ADMIN_TOKEN 后重试。');
        } else {
          handleError(error);
        }
      }
    })();
  });
  refreshButton.addEventListener('click', () => void refreshAll(true));
  window.addEventListener('hashchange', () => {
    state.taskView = null;
    void renderRoute();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeModal();
  });

  void refreshAll(true);
  void refreshConfig();
  connectSse();

  window.setInterval(() => {
    if (state.sse !== 'live') void refreshAll(false);
  }, 10_000);
}

async function refreshAll(rerender: boolean): Promise<void> {
  try {
    const [overview, devices] = await Promise.all([api.overview(), api.devices()]);
    state.overview = overview;
    state.devices = devices.devices;
    authBanner.hidden = true;
    renderChrome();
    if (rerender) await renderRoute();
    else if (route().name === 'overview') await renderRoute();
  } catch (error) {
    handleError(error);
  }
}

async function refreshConfig(): Promise<void> {
  try {
    state.capabilityConfig = await api.config();
  } catch (error) {
    if (!(error instanceof UnauthorizedError)) handleError(error);
  }
}

function handleError(error: unknown): void {
  if (error instanceof UnauthorizedError) {
    showAuthBanner();
    state.sse = 'offline';
    renderSse();
    return;
  }
  if (error instanceof ApiError) {
    const hint = errorHint(error.code);
    toastRoot.textContent = hint ? `${hint}（${error.code}）` : error.message;
    toastRoot.className = 'toast bad';
    toastRoot.hidden = false;
    return;
  }
  toastRoot.textContent = error instanceof Error ? error.message : String(error);
  toastRoot.className = 'toast bad';
  toastRoot.hidden = false;
}

function notify(message: string, kind: 'ok' | 'bad' | 'info' = 'info'): void {
  toastElement(toastRoot, message, kind);
}

function showAuthBanner(message?: string): void {
  authBanner.hidden = false;
  if (message) {
    authHint.textContent = message;
    authHint.classList.add('error');
  } else {
    authHint.textContent = '服务端设置了 ADMIN_TOKEN，请输入令牌后继续。';
    authHint.classList.remove('error');
  }
}

/* -------------------------------- routing -------------------------------- */

type Route =
  | { name: 'overview' }
  | { name: 'projects' }
  | { name: 'project'; id: string }
  | { name: 'device'; id: string }
  | { name: 'task'; id: string };

function route(): Route {
  const raw = window.location.hash.replace(/^#\/?/, '');
  const [kind, id] = raw.split('/');
  if (kind === 'device' && id) return { name: 'device', id: decodeURIComponent(id) };
  if (kind === 'project' && id) return { name: 'project', id: decodeURIComponent(id) };
  if (kind === 'task' && id) return { name: 'task', id: decodeURIComponent(id) };
  if (kind === 'projects') return { name: 'projects' };
  return { name: 'overview' };
}

async function renderRoute(): Promise<void> {
  const current = route();
  renderChrome();
  if (current.name === 'overview') {
    state.taskView = null;
    await renderOverview();
    return;
  }
  if (current.name === 'projects') {
    state.taskView = null;
    await renderProjectsPage();
    return;
  }
  if (current.name === 'project') {
    state.taskView = null;
    await renderProjectPage(current.id);
    return;
  }
  if (current.name === 'device') {
    state.taskView = null;
    await renderDevicePage(current.id);
    return;
  }
  await renderTaskPage(current.id);
}

/* -------------------------------- chrome -------------------------------- */

function renderChrome(): void {
  renderTopStats();
  renderSse();
  renderDeviceRail();
  const current = route();
  document.querySelectorAll<HTMLElement>('[data-nav]').forEach((link) => {
    const nav = link.dataset['nav'];
    link.classList.toggle(
      'active',
      (nav === 'overview' && current.name === 'overview') ||
        (nav === 'projects' &&
          (current.name === 'projects' || current.name === 'project')),
    );
  });
}

function renderTopStats(): void {
  clear(topStats);
  if (!state.overview) {
    topStats.appendChild(h('span', { class: 'stat-chip' }, '加载中…'));
    return;
  }
  const overview = state.overview;
  topStats.appendChild(
    h(
      'span',
      { class: `stat-chip ${overview.devices.online > 0 ? 'ok' : ''}` },
      '在线设备',
      h('strong', {}, `${overview.devices.online}/${overview.devices.total}`),
    ),
  );
  topStats.appendChild(
    h(
      'span',
      { class: `stat-chip ${overview.projects.online > 0 ? 'ok' : ''}` },
      '在线项目',
      h('strong', {}, `${overview.projects.online}/${overview.projects.total}`),
    ),
  );
  topStats.appendChild(
    h(
      'span',
      { class: `stat-chip ${overview.tasks.running > 0 ? 'ok' : ''}` },
      '运行中',
      h('strong', {}, String(overview.tasks.running)),
    ),
  );
  topStats.appendChild(
    h(
      'span',
      { class: `stat-chip ${overview.tasks.queued > 0 ? 'warn' : ''}` },
      '排队',
      h('strong', {}, String(overview.tasks.queued)),
    ),
  );
  if (overview.tasks.lost > 0) {
    topStats.appendChild(
      h('span', { class: 'stat-chip bad' }, '失联', h('strong', {}, String(overview.tasks.lost))),
    );
  }
  topStats.appendChild(
    h(
      'span',
      { class: 'stat-chip' },
      'Agent',
      h('strong', {}, `${overview.agents.ready}/${overview.agents.total}`),
    ),
  );
  topStats.appendChild(h('span', { class: 'stat-chip' }, '运行', h('strong', {}, uptime(overview.uptimeSec))));
}

function renderSse(): void {
  sseStatus.dataset['state'] = state.sse;
  const label = sseStatus.querySelector<HTMLElement>('.sse-label');
  if (label) {
    label.textContent = state.sse === 'live' ? '实时' : state.sse === 'connecting' ? '连接中' : '已断开';
  }
}

function renderDeviceRail(): void {
  clear(deviceList);
  deviceCount.textContent = String(state.devices.length);
  if (state.devices.length === 0) {
    deviceList.appendChild(h('div', { class: 'empty small' }, '还没有设备接入'));
    return;
  }
  const sorted = [...state.devices].sort((a, b) => {
    if (a.online !== b.online) return a.online ? -1 : 1;
    return a.hostname.localeCompare(b.hostname);
  });
  const current = route();
  for (const device of sorted) {
    const view = deviceState(device);
    const active = current.name === 'device' && current.id === device.deviceId;
    const capacity = device.capacity;
    const item = h(
      'a',
      {
        class: `device-item ${active ? 'active' : ''}`,
        href: `#/device/${encodeURIComponent(device.deviceId)}`,
        title: device.deviceId,
      },
      h('span', { class: `dot ${device.online ? (device.stale ? 'stale' : 'online') : 'offline'}` }),
      h(
        'span',
        { class: 'meta' },
        h('span', { class: 'name' }, device.hostname || shortId(device.deviceId)),
        h(
          'span',
          { class: 'sub' },
          `${platformLabel(device.platform)} · ${view.label}${
            capacity ? ` · ${capacity.running ?? 0}/${capacity.maxTasks}` : ''
          }`,
        ),
      ),
      h('span', { class: 'mini' }, `${device.agents.filter((agent) => agent.status === 'ready').length}个`),
    );
    deviceList.appendChild(item);
  }
}

/* ------------------------------- overview ------------------------------- */

async function renderOverview(): Promise<void> {
  const overview = state.overview;
  let tasks: Task[] = [];
  try {
    tasks = (await api.tasks('?limit=40')).tasks;
  } catch (error) {
    handleError(error);
  }
  if (!overview) {
    content.replaceChildren(h('div', { class: 'skeleton' }, h('span', { class: 'spinner' }), '加载中…'));
    return;
  }

  const page = h('div', { class: 'page' });
  page.appendChild(
    h(
      'div',
      { class: 'page-head' },
      h(
        'div',
        { class: 'titles' },
        h('div', { class: 'kicker' }, '设备'),
        h('h1', {}, '连接中的 Agent Bridge'),
        h(
          'div',
          { class: 'sub' },
          `${overview.devices.online} 台在线 / ${overview.devices.total} 台已绑定 · 容量 ${overview.capacity.running}/${overview.capacity.maxTasks} 运行、${overview.capacity.queued} 排队`,
        ),
      ),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => void refreshAll(true) }, '刷新')),
    ),
  );

  page.appendChild(
    h(
      'div',
      { class: 'grid cols-4' },
      statCard('在线设备', `${overview.devices.online}/${overview.devices.total}`, overview.devices.online > 0 ? 'ok' : '', `${overview.devices.stale} 台心跳异常`),
      statCard('运行中任务', String(overview.tasks.running), overview.tasks.running > 0 ? 'ok' : '', `${overview.tasks.queued} 个排队`),
      statCard('失败 / 超时', String(overview.tasks.failed + overview.tasks.timeout), overview.tasks.failed + overview.tasks.timeout > 0 ? 'bad' : '', `${overview.tasks.cancelled} 个已取消`),
      statCard('可用 Agent', `${overview.agents.ready}/${overview.agents.total}`, '', '所有设备的探测结果合计'),
    ),
  );

  if (state.devices.length === 0) {
    page.appendChild(
      h(
        'div',
        { class: 'panel' },
        h(
          'div',
          { class: 'empty' },
          h('div', { class: 'big' }, '等待第一台 bridge 接入'),
          h('div', {}, '在任意一台装了 agent-bridge 的机器上执行：'),
          h('code', {}, `agent-bridge connect ${window.location.origin}`),
          h('div', { class: 'small muted' }, '浏览器会打开授权页；确认后设备会出现在这里。'),
        ),
      ),
    );
  } else {
    const grid = h('div', { class: 'device-grid' });
    for (const device of state.devices) grid.appendChild(deviceCard(device));
    page.appendChild(h('div', { class: 'panel' }, h('div', { class: 'panel-head' }, h('span', { class: 'title' }, '设备'), h('span', { class: 'hint' }, `${state.devices.length} 台`)), h('div', { class: 'panel-body' }, grid)));
  }

  page.appendChild(
    h(
      'div',
      { class: 'panel' },
      h('div', { class: 'panel-head' }, h('span', { class: 'title' }, '最近任务'), h('span', { class: 'hint' }, '按更新时间倒序')),
      tasks.length === 0
        ? h('div', { class: 'empty' }, '还没有任务。打开设备详情即可下发。')
        : h('div', { class: 'table-wrap' }, taskTable(tasks, true)),
    ),
  );

  content.replaceChildren(page);
}

function statCard(label: string, value: string, tone: string, hint: string): HTMLElement {
  return h(
    'div',
    { class: `stat-card ${tone}` },
    h('div', { class: 'label' }, label),
    h('div', { class: 'value' }, value),
    h('div', { class: 'hint' }, hint),
  );
}

function deviceCard(device: Device): HTMLElement {
  const view = deviceState(device);
  const capacity = device.capacity;
  const ready = device.agents.filter((agent) => agent.status === 'ready').length;
  return h(
    'a',
    { class: 'device-card', href: `#/device/${encodeURIComponent(device.deviceId)}` },
    h(
      'div',
      { class: 'card-top' },
      h(
        'div',
        {},
        h('div', { class: 'host' }, device.hostname || shortId(device.deviceId)),
        h('div', { class: 'os' }, `${platformLabel(device.platform)} · CLI ${device.cliVersion}`),
      ),
      badge(view.label, view.tone),
    ),
    h(
      'div',
      { class: 'kv' },
      h('span', {}, '最后心跳 ', h('b', {}, relative(device.lastSeenAt))),
      h('span', {}, 'Agent ', h('b', {}, `${ready}/${device.agents.length}`)),
      h('span', {}, '能力 ', h('b', {}, String(device.capabilities.length))),
    ),
    capacity ? capacityBar(capacity) : h('div', { class: 'muted small' }, '尚未上报容量'),
    h(
      'div',
      { class: 'foot' },
      h('span', { class: 'agent-line' }, ready > 0 ? h('b', {}, `${ready} 个 Agent 可派发`) : '没有可用 Agent'),
      h('span', { class: 'mono muted' }, shortId(device.deviceId)),
    ),
  );
}

function capacityBar(capacity: Capacity): HTMLElement {
  const running = capacity.running ?? 0;
  const max = capacity.maxTasks;
  const ratio = max > 0 ? Math.min(100, Math.round((running / max) * 100)) : 0;
  const tone = ratio >= 90 ? 'full' : ratio >= 60 ? 'hot' : '';
  return h(
    'div',
    { class: 'capacity' },
    h('div', { class: 'labels' }, h('span', {}, '容量'), h('span', {}, `${running}/${max} 运行 · ${capacity.queued ?? 0} 排队`)),
    h('div', { class: 'bar' }, h('div', { class: `fill ${tone}`, style: { width: `${ratio}%` } })),
  );
}

/* -------------------------------- device -------------------------------- */

async function renderDevicePage(
  deviceId: string,
  options: { preserveScroll?: boolean } = {},
): Promise<void> {
  const seq = ++state.deviceRequestSeq;
  const preserveScroll = options.preserveScroll === true;
  if (!preserveScroll) {
    content.replaceChildren(h('div', { class: 'skeleton' }, h('span', { class: 'spinner' }), '加载设备…'));
  }
  let detail: DeviceDetail;
  try {
    detail = await api.device(deviceId);
  } catch (error) {
    handleError(error);
    if (preserveScroll) return;
    content.replaceChildren(
      h('div', { class: 'page' }, h('div', { class: 'panel' }, h('div', { class: 'empty' }, '设备不存在或已下线'))),
    );
    return;
  }
  if (seq !== state.deviceRequestSeq) return;
  const scrollY = preserveScroll ? window.scrollY : 0;
  const device = detail.device;
  const view = deviceState(device);
  const page = h('div', { class: 'page' });

  page.appendChild(
    h(
      'div',
      { class: 'page-head' },
      h(
        'div',
        { class: 'titles' },
        h('div', { class: 'kicker' }, h('a', { href: '#/' }, '← 设备')),
        h('h1', {}, device.hostname || shortId(device.deviceId)),
        h(
          'div',
          { class: 'sub' },
          `${platformLabel(device.platform)} · bridge ${device.cliVersion} · ${device.deviceId}`,
        ),
      ),
      h(
        'div',
        { class: 'actions' },
        badge(view.label, view.tone),
        h(
          'button',
          {
            class: 'btn',
            type: 'button',
            disabled: !device.online,
            onclick: async () => {
              try {
                await api.scan(device.deviceId);
                notify('已请求重新扫描', 'ok');
              } catch (error) {
                handleError(error);
              }
            },
          },
          '重新扫描',
        ),
        h(
          'button',
          {
            class: 'btn',
            type: 'button',
            disabled: !device.online,
            onclick: async () => {
              try {
                await api.ping(device.deviceId);
                notify('已发送 ping', 'ok');
              } catch (error) {
                handleError(error);
              }
            },
          },
          'Ping',
        ),
        h(
          'button',
          {
            class: 'btn primary',
            type: 'button',
            disabled: !device.online || device.agents.length === 0,
            onclick: () => openDispatchModal(device),
          },
          '下发任务',
        ),
      ),
    ),
  );

  if (!device.online) {
    page.appendChild(
      h(
        'div',
        { class: 'notice warn' },
        `设备当前离线${device.lastDisconnectedAt ? `，最后断开于 ${relative(device.lastDisconnectedAt)}` : ''}。bridge 会自动以 1s→30s 退避重连。`,
      ),
    );
  }

  const ready = device.agents.filter((agent) => agent.status === 'ready').length;
  page.appendChild(
    h(
      'div',
      { class: 'grid cols-4' },
      statCard('Agent', `${ready}/${device.agents.length}`, ready > 0 ? 'ok' : '', `${device.agents.filter((agent) => agent.steps).length} 个支持步骤流`),
      statCard('容量', device.capacity ? `${device.capacity.running ?? 0}/${device.capacity.maxTasks}` : '—', '', device.capacity ? `${device.capacity.queued ?? 0} 排队 · 上限队列 ${device.capacity.maxQueued}` : '未上报'),
      statCard('最后心跳', relative(device.lastSeenAt), device.stale ? 'warn' : '', `绑定于 ${relative(device.boundAt)}`),
      statCard('任务', String(detail.tasks.length), '', '最近 30 条'),
    ),
  );

  const info = h(
    'div',
    { class: 'panel' },
    h('div', { class: 'panel-head' }, h('span', { class: 'title' }, '连接与执行策略')),
    h(
      'div',
      { class: 'panel-body' },
      h(
        'div',
        { class: 'kv-grid' },
        kv('协议版本', '1.0'),
        kv('最后连接', device.lastConnectedAt ? relative(device.lastConnectedAt) : '—'),
        kv('最后断开', device.lastDisconnectedAt ? relative(device.lastDisconnectedAt) : '—'),
        kv('权限策略', device.execution?.permissionPolicy ?? '未上报'),
        kv('交互', device.execution ? (device.execution.interactionEnabled ? `开启 · ${device.execution.interactionTimeoutMs}ms` : '关闭') : '未上报'),
        kv('外部沙箱', device.execution ? (device.execution.externalSandbox ? '已声明' : '否') : '未上报'),
      ),
      h('div', { class: 'chips', style: { marginTop: '14px' } }, ...capabilityChips(device.capabilities)),
    ),
  );
  page.appendChild(info);

  page.appendChild(capabilityPanel(device, detail));
  page.appendChild(maintenancePanel(device, detail.maintenance ?? []));
  if (detail.projectCandidates.length > 0) {
    page.appendChild(candidatePanel(device, detail.projectCandidates));
  }
  if (detail.projects.length > 0) {
    page.appendChild(projectPanel(device, detail.projects));
  }

  page.appendChild(
    h(
      'div',
      { class: 'panel' },
      h('div', { class: 'panel-head' }, h('span', { class: 'title' }, '容量走势'), h('span', { class: 'hint' }, '最近 60 次容量上报')),
      h('div', { class: 'panel-body' }, capacityChart(detail.capacitySamples)),
    ),
  );

  page.appendChild(
    h(
      'div',
      { class: 'panel' },
      h('div', { class: 'panel-head' }, h('span', { class: 'title' }, '本机 Agent'), h('span', { class: 'hint' }, device.scannedAt ? `扫描于 ${relative(device.scannedAt)}` : '尚未扫描')),
      device.agents.length === 0
        ? h('div', { class: 'empty' }, '还没有 Agent 清单（bridge 首连后会发送 agent_list）')
        : h('div', { class: 'table-wrap' }, agentTable(device.agents)),
    ),
  );

  page.appendChild(
    h(
      'div',
      { class: 'panel' },
      h('div', { class: 'panel-head' }, h('span', { class: 'title' }, '连接历史'), h('span', { class: 'hint' }, '最近 20 次')),
      detail.connections.length === 0
        ? h('div', { class: 'empty' }, '暂无连接记录')
        : h(
            'div',
            { class: 'table-wrap' },
            h(
              'table',
              {},
              h('thead', {}, h('tr', {}, h('th', {}, '连接'), h('th', {}, '来源'), h('th', {}, '持续时间'), h('th', {}, '关闭'))),
              h(
                'tbody',
                {},
                ...detail.connections.map((connection) =>
                  h(
                    'tr',
                    {},
                    h('td', { class: 'mono' }, dateTime(connection.connectedAt)),
                    h('td', { class: 'mono muted' }, connection.remoteAddr ?? '—'),
                    h('td', {}, connection.disconnectedAt ? duration(connection.connectedAt, connection.disconnectedAt) : '进行中'),
                    h('td', { class: 'mono small muted' }, connection.disconnectedAt ? `${connection.closeCode ?? '—'} ${connection.closeReason ?? ''}` : '—'),
                  ),
                ),
              ),
            ),
          ),
    ),
  );

  page.appendChild(
    h(
      'div',
      { class: 'panel' },
      h('div', { class: 'panel-head' }, h('span', { class: 'title' }, '近期任务'), h('span', { class: 'hint' }, '最近 30 条')),
      detail.tasks.length === 0
        ? h('div', { class: 'empty' }, '还没有任务')
        : h('div', { class: 'table-wrap' }, taskTable(detail.tasks, false)),
    ),
  );

  content.replaceChildren(page);
  if (preserveScroll) {
    requestAnimationFrame(() => window.scrollTo(0, scrollY));
  }
}

function maintenancePanel(device: Device, requests: MaintenanceRequest[]): HTMLElement {
  const enabled = device.plugins.some((plugin) => plugin.id === 'opc');
  const actions = h('div', { class: 'actions' });
  const awaiting = requests.filter((item) => item.status === 'awaiting_approval').length;
  const pending = requests.filter((item) => item.status === 'pending').length;
  const refresh = (): void => {
    void renderDevicePage(device.deviceId, { preserveScroll: true });
  };

  const submit = async (
    method: string,
    params: Record<string, unknown>,
    options: { purpose?: string } = {},
  ): Promise<void> => {
    try {
      const response = await api.startMaintenance(device.deviceId, {
        method,
        params,
        purpose: options.purpose ?? 'web-maintenance',
      });
      notify(
        response.request.status === 'awaiting_approval'
          ? `已提交审批：${method}`
          : `已提交维护请求：${method}`,
        'ok',
      );
      refresh();
    } catch (error) {
      handleError(error);
    }
  };

  actions.appendChild(
    h(
      'button',
      {
        class: 'btn',
        type: 'button',
        disabled: !device.online || !enabled,
        onclick: () => submit('capabilities.status', { scope: 'auto' }, { purpose: 'status' }),
      },
      '状态',
    ),
  );
  actions.appendChild(
    h(
      'button',
      {
        class: 'btn',
        type: 'button',
        disabled: !device.online || !enabled,
        onclick: () => submit('projects.scan', {}, { purpose: 'project-scan' }),
      },
      '扫描项目',
    ),
  );
  actions.appendChild(
    h(
      'button',
      {
        class: 'btn',
        type: 'button',
        disabled: !device.online || !enabled,
        onclick: () => {
          const ref = window.prompt('ref（tag / commit）', state.capabilityConfig?.capability.ref ?? '');
          if (!ref) return;
          const commit = window.prompt('固定 commit（40 位）', state.capabilityConfig?.capability.commit ?? '');
          if (!commit) return;
          const targets = window.prompt('targets', 'cli,opencode') ?? 'auto';
          if (!window.confirm(`安装能力层？\nref=${ref}\ncommit=${commit}\ntargets=${targets}\n\n该操作会进入审批队列。`)) {
            return;
          }
          void submit(
            'capabilities.install',
            { ref, commit, targets, scope: 'auto' },
            { purpose: 'install' },
          );
        },
      },
      '安装/更新',
    ),
  );
  actions.appendChild(
    h(
      'button',
      {
        class: 'btn',
        type: 'button',
        disabled: !device.online || !enabled,
        onclick: () => {
          const to = window.prompt('回滚目标 release，例如 dev 或 commit');
          if (!to) return;
          if (!window.confirm(`回滚到 ${to}？\n\n该操作会进入审批队列。`)) return;
          void submit('capabilities.rollback', { to, scope: 'auto' }, { purpose: 'rollback' });
        },
      },
      '回滚',
    ),
  );
  actions.appendChild(
    h(
      'button',
      {
        class: 'btn danger',
        type: 'button',
        disabled: !device.online || !enabled,
        onclick: () => {
          const raw = window.prompt('要清除记录的项目目录（每行一个绝对路径）');
          if (!raw) return;
          const paths = raw
            .split(/\r?\n/)
            .map((item) => item.trim())
            .filter(Boolean);
          if (paths.length === 0) return;
          if (
            !window.confirm(
              `将清除这些项目的助手 session 记录：\n${paths.join('\n')}\n\n此操作不可撤销（会先备份），提交后需要审批。`,
            )
          ) {
            return;
          }
          void submit(
            'projects.forget',
            { paths, sources: ['all'], apply: true },
            { purpose: 'forget-projects' },
          );
        },
      },
      '清除项目记录',
    ),
  );
  actions.appendChild(
    h(
      'button',
      { class: 'btn ghost', type: 'button', onclick: refresh },
      '刷新',
    ),
  );

  const approve = async (request: MaintenanceRequest): Promise<void> => {
    if (!window.confirm(`批准并立即执行？\n${request.method}\n${JSON.stringify(request.params)}`)) {
      return;
    }
    try {
      await api.approveMaintenance(request.id);
      notify('已批准维护请求', 'ok');
      refresh();
    } catch (error) {
      handleError(error);
    }
  };

  const reject = async (request: MaintenanceRequest): Promise<void> => {
    const reason = window.prompt('拒绝原因', '审批被拒绝');
    if (reason === null) return;
    try {
      await api.rejectMaintenance(request.id, reason);
      notify('已拒绝维护请求', 'ok');
      refresh();
    } catch (error) {
      handleError(error);
    }
  };

  const retry = async (request: MaintenanceRequest): Promise<void> => {
    try {
      await api.retryMaintenance(request.id);
      notify('已重试维护请求', 'ok');
      refresh();
    } catch (error) {
      handleError(error);
    }
  };

  const rows = requests.map((request) => {
    const statusTone =
      request.status === 'success'
        ? 'success'
        : request.status === 'pending'
          ? 'running'
          : request.status === 'awaiting_approval'
            ? 'queued'
            : request.status === 'failed' || request.status === 'timeout'
              ? 'failed'
              : 'offline';
    const actionsCell =
      request.status === 'awaiting_approval'
        ? h(
            'div',
            { class: 'actions' },
            h(
              'button',
              {
                class: 'btn',
                type: 'button',
                disabled: !device.online,
                onclick: () => void approve(request),
              },
              '批准',
            ),
            h(
              'button',
              {
                class: 'btn ghost',
                type: 'button',
                onclick: () => void reject(request),
              },
              '拒绝',
            ),
          )
        : request.status === 'failed' ||
            request.status === 'timeout' ||
            request.status === 'cancelled'
          ? h(
              'button',
              {
                class: 'btn ghost',
                type: 'button',
                disabled: !device.online,
                onclick: () => void retry(request),
              },
              '重试',
            )
          : null;
    return h(
      'tr',
      {},
      h('td', { class: 'small muted' }, relative(request.createdAt)),
      h('td', { class: 'mono small' }, request.method),
      h(
        'td',
        {},
        badge(
          request.status === 'awaiting_approval' ? '待审批' : request.status,
          statusTone,
        ),
      ),
      h('td', { class: 'small muted' }, request.approvedBy ?? (request.status === 'awaiting_approval' ? '待审批' : '—')),
      h(
        'td',
        { class: 'small' },
        request.errorMessage ?? (request.result ? JSON.stringify(request.result).slice(0, 120) : '—'),
      ),
      h('td', {}, actionsCell),
    );
  });

  const hint = !enabled
    ? '设备未声明 opc 插件'
    : awaiting > 0
      ? `${awaiting} 个待审批 · ${pending} 个执行中`
      : pending > 0
        ? `${pending} 个执行中`
        : '非 LLM 维护扩展 · 请求落库';

  return h(
    'div',
    { class: 'panel' },
    h(
      'div',
      { class: 'panel-head' },
      h('span', { class: 'title' }, '设备维护'),
      h('span', { class: 'hint' }, hint),
    ),
    h(
      'div',
      { class: 'panel-body' },
      h('div', { style: { marginBottom: '14px' } }, actions),
      requests.length === 0
        ? h('div', { class: 'empty' }, '还没有维护请求')
        : h(
            'div',
            { class: 'table-wrap' },
            h(
              'table',
              { class: 'table' },
              h(
                'thead',
                {},
                h(
                  'tr',
                  {},
                  h('th', {}, '时间'),
                  h('th', {}, '方法'),
                  h('th', {}, '状态'),
                  h('th', {}, '审批'),
                  h('th', {}, '结果'),
                  h('th', {}, ''),
                ),
              ),
              h('tbody', {}, ...rows),
            ),
          ),
    ),
  );
}

function capabilityPanel(device: Device, detail: DeviceDetail): HTMLElement {
  const capability = detail.capability;
  const tone =
    capability.status === 'installed'
      ? 'success'
      : capability.status === 'installing'
        ? 'running'
        : capability.status === 'failed'
          ? 'failed'
          : 'offline';
  const label =
    capability.status === 'installed'
      ? '已安装'
      : capability.status === 'installing'
        ? '安装中'
        : capability.status === 'failed'
          ? '失败'
          : capability.status === 'outdated'
            ? '需更新'
            : '未安装';
  const targets =
    Array.isArray(capability.targets.assistants)
      ? capability.targets.assistants
      : capability.targets.assistants && typeof capability.targets.assistants === 'object'
        ? Object.keys(capability.targets.assistants)
        : [];
  return h(
    'div',
    { class: 'panel' },
    h(
      'div',
      { class: 'panel-head' },
      h('span', { class: 'title' }, '能力层状态'),
      h('span', { class: 'hint' }, '只读 · 安装/回滚/扫描/删除请使用设备维护面板'),
    ),
    h(
      'div',
      { class: 'panel-body' },
      h(
        'div',
        { class: 'kv-grid' },
        h('div', { class: 'kv-item' }, h('div', { class: 'k' }, '状态'), h('div', { class: 'v' }, badge(label, tone))),
        kv('版本', capability.version ?? capability.release ?? '—'),
        kv('Commit', capability.commit ?? '—'),
        kv('Ref', capability.ref ?? '—'),
        kv('已安装', capability.installedAt ? relative(capability.installedAt) : '—'),
        kv('目标', targets.length > 0 ? targets.join(', ') : capability.targets.cli ? 'cli' : '—'),
      ),
      capability.lastError
        ? h('div', { class: 'notice bad', style: { marginTop: '12px' } }, capability.lastError)
        : null,
      h(
        'div',
        { class: 'notice', style: { marginTop: '12px' } },
        `${device.hostname || device.deviceId} 的能力层由 agent-bridge 的 opc 插件维护。`,
      ),
    ),
  );
}

function confidenceBadge(value: string | null): HTMLElement {
  if (value === 'high') return badge('高', 'success');
  if (value === 'medium') return badge('中', 'queued');
  if (value === 'low') return badge('低', 'offline');
  return h('span', { class: 'muted' }, value ?? '—');
}

function candidatePanel(device: Device, candidates: ProjectCandidate[]): HTMLElement {
  const checkboxes: HTMLInputElement[] = [];
  const rows = candidates.map((candidate) => {
    const checkbox = h('input', {
      type: 'checkbox',
      checked: !candidate.imported && candidate.exists,
      disabled: candidate.imported,
    }) as HTMLInputElement;
    checkboxes.push(checkbox);
    return h(
      'tr',
      {},
      h('td', {}, checkbox),
      h(
        'td',
        {},
        h('div', { class: 'mono' }, candidate.path),
        h(
          'div',
          { class: 'small muted' },
          candidate.agents.map((agent) => agent.kind).join(', ') || '未知来源',
        ),
      ),
      h('td', {}, badge(candidate.exists ? '存在' : '路径缺失', candidate.exists ? 'success' : 'offline')),
      h('td', {}, confidenceBadge(candidate.confidence)),
      h('td', { class: 'small muted nowrap' }, candidate.lastUsedAt ? relative(candidate.lastUsedAt) : '—'),
      h('td', {}, candidate.imported ? badge('已导入', 'success') : ''),
    );
  });
  return h(
    'div',
    { class: 'panel' },
    h(
      'div',
      { class: 'panel-head' },
      h('span', { class: 'title' }, '项目候选'),
      h('span', { class: 'hint' }, '置信度仅作参考；导入以路径是否存在为准'),
    ),
    h(
      'div',
      { class: 'table-wrap' },
      h(
        'table',
        {},
        h('thead', {}, h('tr', {}, h('th', {}, '选择'), h('th', {}, '路径'), h('th', {}, '状态'), h('th', {}, '置信度'), h('th', {}, '最后使用'), h('th', {}, ''))),
        h('tbody', {}, ...rows),
      ),
    ),
    h(
      'div',
      { class: 'panel-body', style: { display: 'flex', justifyContent: 'flex-end', gap: '8px' } },
      h(
        'button',
        {
          class: 'btn primary',
          type: 'button',
          onclick: async () => {
            const paths = candidates
              .filter((_candidate, index) => checkboxes[index]?.checked)
              .map((candidate) => candidate.path);
            if (paths.length === 0) {
              notify('请选择至少一个项目', 'bad');
              return;
            }
            try {
              const result = await api.importProjects(device.deviceId, paths);
              notify(`已导入 ${result.created.length} 个项目`, 'ok');
              await renderDevicePage(device.deviceId, { preserveScroll: true });
            } catch (error) {
              handleError(error);
            }
          },
        },
        '导入选中',
      ),
    ),
  );
}

function projectPanel(device: Device, projects: Project[]): HTMLElement {
  return h(
    'div',
    { class: 'panel' },
    h(
      'div',
      { class: 'panel-head' },
      h('span', { class: 'title' }, '设备项目'),
      h('a', { class: 'hint', href: '#/projects' }, '项目管理 →'),
    ),
    h(
      'div',
      { class: 'table-wrap' },
      h(
        'table',
        {},
        h('thead', {}, h('tr', {}, h('th', {}, '名称'), h('th', {}, 'cwd'), h('th', {}, '默认 Agent'), h('th', {}, '来源'), h('th', {}, ''))),
        h(
          'tbody',
          {},
          ...projects.map((project) =>
            h(
              'tr',
              {},
              h(
                'td',
                {},
                h('a', { href: `#/project/${encodeURIComponent(project.id)}` }, project.name),
              ),
              h('td', { class: 'mono small' }, project.cwd),
              h('td', { class: 'small' }, project.defaultAgent ?? '—'),
              h('td', { class: 'small muted' }, project.source),
              h(
                'td',
                {},
                h(
                  'button',
                  {
                    class: 'btn small',
                    type: 'button',
                    onclick: () =>
                      openDispatchModal(device, {
                        cwd: project.cwd,
                        ...(project.defaultAgent ? { agentType: project.defaultAgent } : {}),
                      }),
                  },
                  '下发任务',
                ),
              ),
            ),
          ),
        ),
      ),
    ),
  );
}

function readyAgents(device: Device): Agent[] {
  return device.agents.filter((agent) => agent.status === 'ready');
}

function agentOptions(device: Device, preselected?: string): HTMLSelectElement {
  const agents = readyAgents(device);
  const select = h(
    'select',
    { name: 'agentType' },
    ...agents.map((agent) => h('option', { value: agent.kind }, `${agent.display} (${agent.kind})`)),
  ) as HTMLSelectElement;
  if (preselected && agents.some((agent) => agent.kind === preselected)) {
    select.value = preselected;
  }
  return select;
}

function kv(key: string, value: string): HTMLElement {
  return h('div', { class: 'kv-item' }, h('div', { class: 'k' }, key), h('div', { class: 'v' }, value));
}

const KNOWN_CAPABILITIES = [
  'diff',
  'service-token',
  'queue',
  'scan-progress',
  'cloud-events',
  'capacity',
  'task-step',
  'task-message',
  'task-snapshot',
  'session-control',
  'session-multi-turn',
  'session-feed',
  'task-interaction',
  'elicitation-form',
  'artifact-upload',
  'artifact-download',
  'interaction-url',
  'permission-mode',
  'artifact-inline',
  'approval-ledger',
];

function capabilityChips(capabilities: string[]): HTMLElement[] {
  const all = [...KNOWN_CAPABILITIES, ...capabilities.filter((item) => !KNOWN_CAPABILITIES.includes(item))];
  return all.map((capability) =>
    h(
      'span',
      { class: `chip ${capabilities.includes(capability) ? 'on' : ''}`, title: capabilities.includes(capability) ? '已声明' : '未声明' },
      capability,
    ),
  );
}

function agentTable(agents: Agent[]): HTMLElement {
  return h(
    'table',
    {},
    h(
      'thead',
      {},
      h('tr', {}, h('th', {}, 'Agent'), h('th', {}, '状态'), h('th', {}, '版本'), h('th', {}, '凭据'), h('th', {}, '步骤流'), h('th', {}, '执行模式')),
    ),
    h(
      'tbody',
      {},
      ...agents.map((agent) => {
        const tone = agent.status === 'ready' ? 'success' : agent.status === 'installed_no_cred' ? 'cancelled' : 'offline';
        const label = agent.status === 'ready' ? '可用' : agent.status === 'installed_no_cred' ? '缺凭据' : '未安装';
        const modes = agent.executionModes?.map((mode) => `${mode.mode}:${mode.permissionModes.join('/')}`).join(' · ') ?? '—';
        return h(
          'tr',
          {},
          h(
            'td',
            {},
            h(
              'div',
              { class: 'agent-cell' },
              agent.logo && agent.logo.startsWith('data:image/svg+xml')
                ? h('img', { src: agent.logo, class: 'agent-logo', alt: '' })
                : h('span', { class: 'agent-logo' }, agent.display.slice(0, 1).toUpperCase()),
              h(
                'div',
                {},
                h('div', {}, agent.display),
                h('div', { class: 'mono muted small' }, agent.kind),
              ),
            ),
          ),
          h('td', {}, badge(label, tone)),
          h('td', { class: 'mono small' }, agent.version ?? '—'),
          h('td', { class: 'mono small muted' }, agent.credentialSource ?? '—'),
          h('td', {}, agent.steps === false ? h('span', { class: 'muted small' }, '不支持') : h('span', { class: 'small' }, '支持')),
          h('td', { class: 'mono small muted' }, modes),
        );
      }),
    ),
  );
}

function capacityChart(samples: CapacitySample[]): HTMLElement {
  if (samples.length < 2) {
    return h('div', { class: 'muted small' }, samples.length === 0 ? '还没有容量采样。' : '采样不足，等待下一次调度变化。');
  }
  const width = 640;
  const height = 54;
  const max = Math.max(1, ...samples.map((sample) => Math.max(sample.maxTasks, sample.running, sample.queued)));
  const points = (key: 'running' | 'queued'): string =>
    samples
      .map((sample, index) => {
        const x = (index / (samples.length - 1)) * width;
        const y = height - (sample[key] / max) * (height - 6) - 3;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  const lineRunning = svg('polyline', {
    points: points('running'),
    fill: 'none',
    stroke: '#5aa9ff',
    'stroke-width': '2',
    'stroke-linejoin': 'round',
  });
  const lineQueued = svg('polyline', {
    points: points('queued'),
    fill: 'none',
    stroke: '#b18cff',
    'stroke-width': '1.5',
    'stroke-dasharray': '4 3',
    'stroke-linejoin': 'round',
  });
  const chart = svg('svg', { viewBox: `0 0 ${width} ${height}`, class: 'sparkline', preserveAspectRatio: 'none' }, lineQueued, lineRunning);
  return h(
    'div',
    {},
    chart,
    h(
      'div',
      { class: 'small muted', style: { display: 'flex', gap: '16px', marginTop: '6px' } },
      h('span', {}, '— 运行中'),
      h('span', {}, '-- 排队中'),
      h('span', {}, `峰值 ${max}`),
    ),
  );
}

/* --------------------------------- tasks --------------------------------- */

function taskKindLabel(kind: string): string {
  return kind;
}

function taskTable(tasks: Task[], showDevice: boolean): HTMLElement {
  const headCells = ['状态', '任务', 'Agent', ...(showDevice ? ['设备'] : []), '耗时', '更新'];
  return h(
    'table',
    {},
    h('thead', {}, h('tr', {}, ...headCells.map((cell) => h('th', {}, cell)))),
    h(
      'tbody',
      {},
      ...tasks.map((task) => {
        const view = statusView(task);
        const device = state.devices.find((item) => item.deviceId === task.deviceId);
        return h(
          'tr',
          {
            class: 'clickable',
            onclick: () => {
              window.location.hash = `#/task/${encodeURIComponent(task.taskId)}`;
            },
          },
          h('td', {}, badge(view.label, view.tone)),
          h('td', {}, h('div', { class: 'mono' }, shortId(task.taskId)), task.taskKind !== 'task' ? h('div', { class: 'small' }, taskKindLabel(task.taskKind)) : null, task.errorCode ? h('div', { class: 'small muted' }, task.errorCode) : null),
          h('td', {}, task.agentType || h('span', { class: 'muted' }, '—')),
          ...(showDevice
            ? [h('td', {}, device?.hostname ?? h('span', { class: 'mono muted' }, shortId(task.deviceId)))]
            : []),
          h('td', { class: 'nowrap' }, duration(task.createdAt, task.updatedAt)),
          h('td', { class: 'nowrap muted small' }, relative(task.updatedAt)),
        );
      }),
    ),
  );
}

/* ------------------------------- task page ------------------------------- */

async function renderTaskPage(taskId: string): Promise<void> {
  const seq = ++state.taskRequestSeq;
  content.replaceChildren(h('div', { class: 'skeleton' }, h('span', { class: 'spinner' }), '加载任务…'));
  let detail: TaskDetail;
  try {
    detail = await api.task(taskId);
  } catch (error) {
    handleError(error);
    content.replaceChildren(h('div', { class: 'page' }, h('div', { class: 'panel' }, h('div', { class: 'empty' }, '任务不存在'))));
    return;
  }
  if (seq !== state.taskRequestSeq) return;

  const task = detail.task;
  const device = state.devices.find((item) => item.deviceId === task.deviceId);
  const page = h('div', { class: 'page' });
  const statusSlot = h('span', { id: 'task-status-slot' }, taskStatusBadge(task));
  const resultSlot = h('div', { id: 'task-result-slot' }, resultPanel(task));
  const autoScroll = h('input', { type: 'checkbox', checked: true }) as HTMLInputElement;
  const logBody = h('div', { class: 'log-body', id: 'task-log' });
  const stepBody = h('div', { class: 'steps', id: 'task-steps' });
  const messageBody = h('div', { class: 'messages', id: 'task-messages' });
  const interactionSlot = h('div', { id: 'task-interactions' });

  page.appendChild(
    h(
      'div',
      { class: 'page-head' },
      h(
        'div',
        { class: 'titles' },
        h('div', { class: 'kicker' }, h('a', { href: device ? `#/device/${encodeURIComponent(device.deviceId)}` : '#/' }, `← ${device?.hostname ?? '设备'}`)),
        h('h1', {}, `${task.agentType || '任务'} ${h('span', { class: 'mono muted', style: { fontSize: '13px' } }, shortId(task.taskId))}`),
        h('div', { class: 'sub' }, `${task.cwd || '未记录 cwd'} · ${task.sessionMode ?? 'task'} · ${task.permissionMode ?? 'default'}`),
      ),
      h(
        'div',
        { class: 'actions' },
        statusSlot,
        h('button', { class: 'btn', type: 'button', onclick: () => void refreshTask(task.taskId) }, '刷新'),
        h(
          'button',
          {
            class: 'btn',
            type: 'button',
            disabled: !device?.online,
            onclick: async () => {
              try {
                await api.syncTask(task.taskId);
                notify('已请求 get_task 补取历史', 'ok');
              } catch (error) {
                handleError(error);
              }
            },
          },
          '补取历史',
        ),
        task.status === 'running' && !task.lost
          ? h(
              'button',
              {
                class: 'btn danger',
                type: 'button',
                onclick: async () => {
                  if (!window.confirm('确认取消这个任务？')) return;
                  try {
                    await api.cancelTask(task.taskId);
                    notify('已发送取消请求', 'ok');
                  } catch (error) {
                    handleError(error);
                  }
                },
              },
              '取消任务',
            )
          : null,
      ),
    ),
  );

  if (task.feedIncomplete) {
    page.appendChild(h('div', { class: 'notice warn' }, 'bridge 标记 feedIncomplete：canonical 会话流未完整收尾，本页展示的内容可能不完整。'));
  }
  if (task.lost) {
    page.appendChild(h('div', { class: 'notice bad' }, '平台看门狗已将任务标记为失联：设备离线且长时间没有事件。bridge 只上报它知道的状态。'));
  }
  if (task.pendingAck) {
    page.appendChild(h('div', { class: 'notice' }, '任务已写入 WebSocket，正在等待 bridge 的第一条 task_status 确认。'));
  }
  if (task.errorCode) {
    page.appendChild(h('div', { class: 'notice bad' }, `${errorHint(task.errorCode) ?? task.errorCode}（${task.errorCode}）`));
  }

  page.appendChild(
    h(
      'div',
      { class: 'panel' },
      h(
        'div',
        { class: 'panel-body' },
        h(
          'div',
          { class: 'task-summary' },
          kv('状态', statusView(task).label),
          kv('类型', taskKindLabel(task.taskKind)),
          kv('创建', dateTime(task.createdAt)),
          kv('更新', `${relative(task.updatedAt)} · ${duration(task.createdAt, task.updatedAt)}`),
          kv('发起人', task.requestedBy ?? '—'),
          kv('用途', task.purpose ?? '—'),
          kv('退出码', task.exitCode === null ? '—' : String(task.exitCode)),
          kv('最后事件序号', task.lastEventSeq === null ? '—' : String(task.lastEventSeq)),
          kv('队列位置', task.queuePosition === null ? '—' : String(task.queuePosition)),
        ),
      ),
    ),
  );

  page.appendChild(
    h(
      'div',
      { class: 'task-layout' },
      h(
        'div',
        { class: 'panel log-panel' },
        h(
          'div',
          { class: 'panel-head' },
          h('span', { class: 'title' }, '实时日志'),
          h('label', { class: 'log-toolbar' }, autoScroll, '自动滚动'),
        ),
        logBody,
      ),
      h(
        'div',
        { class: 'panel' },
        h('div', { class: 'panel-head' }, h('span', { class: 'title' }, '步骤流'), h('span', { class: 'hint' }, '动态步骤，无预定义总数')),
        h('div', { class: 'panel-body' }, stepBody, messageBody),
      ),
    ),
  );

  page.appendChild(resultSlot);
  if (task.diff) page.appendChild(diffPanel(task));
  page.appendChild(interactionSlot);

  content.replaceChildren(page);

  const view: TaskView = {
    detail,
    lastEventId: detail.lastEventId,
    logs: logBody,
    steps: stepBody,
    messages: messageBody,
    result: resultSlot,
    interactions: interactionSlot,
    autoscroll: true,
    logLines: 0,
    submissions: new Map(),
    interactionErrors: new Map(),
  };
  state.taskView = view;
  autoScroll.addEventListener('change', () => {
    view.autoscroll = autoScroll.checked;
  });

  const events = [...detail.events].sort((a, b) => a.id - b.id);
  for (const event of events) appendTaskEvent(view, event);
  scrollLogs(view.logs, true);
  updateTaskSlots(task);
  renderInteractions(view);
  // 关闭「详情请求」与「开始订阅」之间的窗口：把这段时间内产生的事件补上。
  void refreshTask(task.taskId);
}

async function refreshTask(taskId: string): Promise<void> {
  if (route().name !== 'task') return;
  const view = state.taskView;
  if (!view) return;
  const since = view.lastEventId;
  try {
    const data = await api.taskEvents(taskId, since);
    if (state.taskView !== view) return;
    for (const event of data.events) appendTaskEvent(view, event);
    view.lastEventId = Math.max(view.lastEventId, data.lastEventId);
    const detail = await api.task(taskId);
    view.detail = detail;
    reconcileInteractionSubmissions(view);
    updateTaskSlots(detail.task);
    view.result.replaceChildren(resultPanel(detail.task));
    renderInteractions(view);
  } catch (error) {
    handleError(error);
  }
}

function reconcileInteractionSubmissions(view: TaskView): void {
  for (const interaction of view.detail.interactions) {
    if (effectiveRequestState(interaction) !== 'pending') {
      view.submissions.delete(interaction.requestId);
    } else if (interaction.state === 'failed') {
      // bridge 明确返回无效/冲突时，允许用户换新 responseId 重试。
      view.submissions.delete(interaction.requestId);
    }
    if (interaction.state === 'accepted' || interaction.state === 'declined') {
      view.interactionErrors.delete(interaction.requestId);
    }
  }
}

function taskStatusBadge(task: Task): HTMLElement {
  const view = statusView(task);
  return badge(view.label, view.tone);
}

function updateTaskSlots(task: Task): void {
  const slot = document.querySelector('#task-status-slot');
  if (slot) slot.replaceChildren(taskStatusBadge(task));
  const resultSlot = document.querySelector('#task-result-slot');
  if (resultSlot) resultSlot.replaceChildren(resultPanel(task));
}

function resultPanel(task: Task): HTMLElement {
  if (!task.result) {
    return h(
      'div',
      { class: 'panel' },
      h('div', { class: 'panel-head' }, h('span', { class: 'title' }, '最终回答')),
      h('div', { class: 'empty' }, task.status === 'running' ? '任务尚未结束' : '没有回传 result'),
    );
  }
  return h(
    'div',
    { class: 'panel' },
    h('div', { class: 'panel-head' }, h('span', { class: 'title' }, '最终回答'), task.feedIncomplete ? h('span', { class: 'hint' }, '可能不完整') : null),
    h('pre', { class: 'result' }, task.result),
  );
}

function diffPanel(task: Task): HTMLElement {
  return h(
    'div',
    { class: 'panel' },
    h(
      'div',
      { class: 'panel-head' },
      h('span', { class: 'title' }, 'Diff'),
      h('span', { class: 'hint' }, task.changedFiles.length > 0 ? `${task.changedFiles.length} 个文件${task.diffTruncated ? ' · 已截断' : ''}` : task.diffTruncated ? '已截断' : ''),
    ),
    h('pre', { class: 'diff' }, task.diff ?? ''),
    task.changedFiles.length > 0
      ? h('div', { class: 'panel-body' }, h('div', { class: 'chips' }, ...task.changedFiles.map((file) => h('span', { class: 'chip' }, file))))
      : null,
  );
}

function renderInteractions(view: TaskView): void {
  clear(view.interactions);
  const list = [...view.detail.interactions].sort((a, b) => {
    const pending = (item: Interaction): number => {
      const state = effectiveRequestState(item);
      return state === 'pending' || state === 'submitting' ? 0 : 1;
    };
    return pending(a) - pending(b) || b.updatedAt.localeCompare(a.updatedAt);
  });
  if (list.length === 0) return;
  view.interactions.appendChild(
    h(
      'div',
      { class: 'panel' },
      h(
        'div',
        { class: 'panel-head' },
        h('span', { class: 'title' }, '交互'),
        h('span', { class: 'hint' }, 'ACP 权限 / 表单；提交后以 bridge 结果为准'),
      ),
      h('div', { class: 'panel-body interaction-list' }, ...list.map((item) => interactionCard(view, item))),
    ),
  );
}

function effectiveRequestState(interaction: Interaction): string {
  if (interaction.requestState) return interaction.requestState;
  return interaction.state === 'pending' ? 'pending' : interaction.state;
}

function interactionCard(view: TaskView, interaction: Interaction): HTMLElement {
  const requestState = effectiveRequestState(interaction);
  const viewState = interactionStateView(interaction);
  const expired = Boolean(
    interaction.expiresAt && Number.isFinite(Date.parse(interaction.expiresAt)) && Date.parse(interaction.expiresAt) <= Date.now(),
  );
  const device = state.devices.find((item) => item.deviceId === view.detail.task.deviceId);
  const offline = Boolean(device && !device.online);
  const submitting = view.submissions.has(interaction.requestId) || requestState === 'submitting';
  const canRespond = requestState === 'pending' && !submitting && !expired && !offline;
  const localError = view.interactionErrors.get(interaction.requestId);
  const card = h(
    'div',
    { class: 'interaction' },
    h(
      'div',
      { class: 'interaction-head' },
      badge(viewState.label, viewState.tone),
      h('span', { class: 'mono small' }, `${interaction.kind} · ${interaction.requestId}`),
      interaction.expiresAt ? h('span', { class: 'muted small' }, `到期 ${relative(interaction.expiresAt)}`) : null,
    ),
  );

  if (interaction.errorCode) {
    card.appendChild(
      h('div', { class: 'notice bad' }, `${errorHint(interaction.errorCode) ?? interaction.errorCode}（${interaction.errorCode}）`),
    );
  }
  if (localError) card.appendChild(h('div', { class: 'notice bad' }, localError));
  if (expired && requestState === 'pending') {
    card.appendChild(h('div', { class: 'notice warn' }, '该交互已过期；提交会被 bridge 拒绝。'));
  }
  if (offline && requestState === 'pending') {
    card.appendChild(h('div', { class: 'notice warn' }, '设备当前离线，暂时不能提交交互。'));
  }

  if (interaction.kind === 'permission') {
    card.appendChild(permissionBody(view, interaction, canRespond));
  } else if (interaction.kind === 'form') {
    card.appendChild(formBody(view, interaction, canRespond));
  } else {
    const body = h('div', { class: 'interaction-body' }, h('div', { class: 'notice' }, `该交互类型暂未支持响应：${interaction.kind}`));
    if (canRespond) body.appendChild(h('div', { class: 'interaction-actions' }, ...decisionButtons(view, interaction)));
    card.appendChild(body);
  }

  if (submitting && requestState === 'pending') {
    card.appendChild(h('div', { class: 'notice' }, '已提交，等待 bridge 确认…'));
  }

  card.appendChild(
    h(
      'details',
      { class: 'interaction-raw' },
      h('summary', {}, '原始 payload'),
      h('pre', { class: 'result' }, JSON.stringify(interaction.payload, null, 2)),
    ),
  );
  if (interaction.result) {
    card.appendChild(
      h(
        'details',
        { class: 'interaction-raw' },
        h('summary', {}, '结果摘要'),
        h('pre', { class: 'result' }, JSON.stringify(interaction.result, null, 2)),
      ),
    );
  }
  return card;
}

function interactionStateView(interaction: Interaction): { label: string; tone: string } {
  const requestState = effectiveRequestState(interaction);
  if (requestState === 'submitting') return { label: '提交中', tone: 'queued' };
  if (requestState === 'pending') {
    return interaction.state === 'failed'
      ? { label: '待重试', tone: 'failed' }
      : { label: '待处理', tone: 'queued' };
  }
  switch (interaction.state) {
    case 'accepted':
      return { label: '已接受', tone: 'success' };
    case 'declined':
      return { label: '已拒绝', tone: 'cancelled' };
    case 'cancelled':
      return { label: '已取消', tone: 'cancelled' };
    case 'expired':
      return { label: '已过期', tone: 'offline' };
    case 'failed':
      return { label: '失败', tone: 'failed' };
    default:
      return { label: interaction.state, tone: 'offline' };
  }
}

function permissionBody(view: TaskView, interaction: Interaction, canRespond: boolean): HTMLElement {
  const options = permissionOptions(interaction.payload);
  const body = h('div', { class: 'interaction-body' });
  let submit: HTMLButtonElement | undefined;
  if (options.length === 0) {
    body.appendChild(h('div', { class: 'notice warn' }, '该权限请求没有提供可选项。'));
  } else {
    let selected = '';
    submit = h(
      'button',
      { class: 'btn primary small', type: 'button', disabled: true, onclick: () => void submitInteraction(view, interaction, 'accepted', { optionId: selected }) },
      '提交选择',
    ) as HTMLButtonElement;
    const groupName = `perm-${interaction.requestId}`;
    for (const option of options) {
      const radio = h('input', {
        type: 'radio',
        name: groupName,
        value: option.optionId,
        disabled: !canRespond,
        onchange: () => {
          selected = option.optionId;
          if (submit) submit.disabled = false;
        },
      }) as HTMLInputElement;
      body.appendChild(
        h(
          'label',
          { class: 'interaction-option' },
          radio,
          h('span', { class: 'interaction-option-name' }, option.name ?? option.optionId),
          option.kind ? h('span', { class: 'mono muted small' }, option.kind) : null,
        ),
      );
    }
  }

  if (canRespond) {
    body.appendChild(
      h(
        'div',
        { class: 'interaction-actions' },
        ...(submit ? [submit] : []),
        ...decisionButtons(view, interaction),
      ),
    );
  } else {
    body.appendChild(
      h(
        'div',
        { class: 'muted small' },
        effectiveRequestState(interaction) === 'pending' ? '当前不可提交' : '该交互已结束',
      ),
    );
  }
  return body;
}

function formBody(view: TaskView, interaction: Interaction, canRespond: boolean): HTMLElement {
  const schema = interaction.payload['requestedSchema'];
  const message = typeof interaction.payload['message'] === 'string' ? interaction.payload['message'] : '';
  const fields = formFields(schema);
  const secret = findSecretField(schema);
  const body = h('div', { class: 'interaction-body' });
  if (message) body.appendChild(h('div', { class: 'interaction-message' }, message));
  if (secret) {
    body.appendChild(
      h('div', { class: 'notice bad' }, `表单要求 secret 字段 ${secret}；bridge 会拒绝该类内容，本页不能提交。`),
    );
  }

  const readers: Array<{ field: FormField; read: () => unknown }> = [];
  for (const field of fields) {
    const controlId = `if_${interaction.requestId}_${field.key}`;
    const label = h(
      'label',
      { class: 'interaction-field', for: controlId },
      h('span', { class: 'interaction-label' }, field.title ?? field.key, field.required ? h('span', { class: 'required' }, ' *') : null),
      field.description ? h('span', { class: 'hint' }, field.description) : null,
    );
    let control: HTMLElement;
    let read: () => unknown;
    if (field.type === 'boolean') {
      const input = h('input', { id: controlId, type: 'checkbox', checked: field.defaultValue === true, disabled: !canRespond }) as HTMLInputElement;
      control = input;
      read = () => input.checked;
    } else if (field.type === 'enum') {
      const values = field.enumValues ?? [];
      const select = h(
        'select',
        { id: controlId, disabled: !canRespond },
        ...values.map((value, index) => h('option', { value: String(index) }, String(value))),
      ) as HTMLSelectElement;
      if (field.defaultValue !== undefined) {
        const index = values.findIndex((value) => value === field.defaultValue);
        if (index >= 0) select.value = String(index);
      }
      control = select;
      read = () => values[Number(select.value)];
    } else if (field.type === 'number' || field.type === 'integer') {
      const input = h('input', {
        id: controlId,
        type: 'number',
        step: field.type === 'integer' ? '1' : 'any',
        disabled: !canRespond,
        ...(field.defaultValue !== undefined ? { value: String(field.defaultValue) } : {}),
      }) as HTMLInputElement;
      control = input;
      read = () => {
        const text = input.value.trim();
        return text ? Number(text) : undefined;
      };
    } else if (field.type === 'json') {
      const textarea = h('textarea', { id: controlId, rows: 3, placeholder: 'JSON', disabled: !canRespond }) as HTMLTextAreaElement;
      control = textarea;
      read = () => {
        const text = textarea.value.trim();
        if (!text) return undefined;
        try {
          return JSON.parse(text) as unknown;
        } catch {
          throw new Error(`字段 ${field.key} 不是合法 JSON`);
        }
      };
    } else {
      const input = h('input', {
        id: controlId,
        type: 'text',
        disabled: !canRespond,
        ...(field.defaultValue !== undefined ? { value: String(field.defaultValue) } : {}),
      }) as HTMLInputElement;
      control = input;
      read = () => {
        const text = input.value.trim();
        return text ? text : undefined;
      };
    }
    label.appendChild(control);
    body.appendChild(label);
    readers.push({ field, read });
  }

  if (fields.length === 0) body.appendChild(h('div', { class: 'muted small' }, '该表单没有可渲染字段。'));
  if (!canRespond) {
    body.appendChild(h('div', { class: 'muted small' }, effectiveRequestState(interaction) === 'pending' ? '当前不可提交' : '该交互已结束'));
    return body;
  }

  const errorSlot = h('div', { class: 'notice bad', hidden: true });
  const accept = h(
    'button',
    {
      class: 'btn primary small',
      type: 'button',
      disabled: Boolean(secret),
      onclick: () => {
        const content: Record<string, unknown> = {};
        const errors: string[] = [];
        for (const { field, read } of readers) {
          try {
            const value = read();
            if (value !== undefined) content[field.key] = value;
          } catch (error) {
            errors.push((error as Error).message);
          }
        }
        const schemaErrors = validateFormContent(schema, content);
        errors.push(...schemaErrors);
        if (errors.length > 0) {
          errorSlot.textContent = errors.join('；');
          errorSlot.hidden = false;
          return;
        }
        void submitInteraction(view, interaction, 'accepted', { content });
      },
    },
    '提交表单',
  ) as HTMLButtonElement;
  body.appendChild(errorSlot);
  body.appendChild(h('div', { class: 'interaction-actions' }, accept, ...decisionButtons(view, interaction)));
  return body;
}

function decisionButtons(view: TaskView, interaction: Interaction): HTMLElement[] {
  return [
    h(
      'button',
      { class: 'btn small', type: 'button', onclick: () => void submitInteraction(view, interaction, 'declined') },
      '拒绝',
    ),
    h(
      'button',
      { class: 'btn ghost small', type: 'button', onclick: () => void submitInteraction(view, interaction, 'cancelled') },
      '取消',
    ),
  ];
}

async function submitInteraction(
  view: TaskView,
  interaction: Interaction,
  state: 'accepted' | 'declined' | 'cancelled',
  payload?: Record<string, unknown>,
): Promise<void> {
  if (view.submissions.has(interaction.requestId)) return;
  const responseId = newResponseId();
  view.submissions.set(interaction.requestId, { responseId, state });
  view.interactionErrors.delete(interaction.requestId);
  renderInteractions(view);
  try {
    await api.respondInteraction(view.detail.task.taskId, interaction.requestId, {
      state,
      ...(payload ? { payload } : {}),
      responseId,
    });
    notify('交互已提交，等待 bridge 确认', 'ok');
  } catch (error) {
    view.submissions.delete(interaction.requestId);
    view.interactionErrors.set(
      interaction.requestId,
      error instanceof Error ? error.message : String(error),
    );
    renderInteractions(view);
    handleError(error);
  }
}

function newResponseId(): string {
  return `rs_${crypto.randomUUID().replaceAll('-', '').slice(0, 20)}`;
}

/* --------------------------- event rendering --------------------------- */

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function appendTaskEvent(view: TaskView, event: TaskEvent): void {
  const payload = record(event.payload) ?? {};
  switch (event.type) {
    case 'task_log': {
      const data = typeof payload['data'] === 'string' ? payload['data'] : '';
      const stream = payload['stream'] === 'stderr' ? 'stderr' : 'stdout';
      for (const line of data.split(/\r?\n/)) {
        if (!line) continue;
        appendLog(view, line, line.startsWith('OPC_DEPLOY ') || line.startsWith('OPC_PROJECT ') ? 'sys' : stream, event.at);
      }
      return;
    }
    case 'task_status': {
      const status = typeof payload['status'] === 'string' ? payload['status'] : '?';
      const phase = typeof payload['phase'] === 'string' ? ` · phase=${payload['phase']}` : '';
      appendLog(view, `── 状态 → ${status}${phase} ──`, 'sys', event.at);
      return;
    }
    case 'task_step': {
      appendStep(view, payload);
      return;
    }
    case 'task_message': {
      appendMessage(view, payload);
      return;
    }
    case 'platform_note': {
      appendLog(view, `⚠ ${typeof payload['text'] === 'string' ? payload['text'] : '平台提示'}`, 'note', event.at);
      return;
    }
    case 'task_snapshot': {
      appendLog(view, `── get_task 补取：${String(payload['mergedEvents'] ?? 0)} 条事件 ──`, 'sys', event.at);
      return;
    }
    case 'task_interaction_request':
    case 'task_interaction_result': {
      appendLog(view, `── 交互 ${event.type}：${String(payload['kind'] ?? payload['state'] ?? '')} ──`, 'sys', event.at);
      return;
    }
    case 'task_artifact':
    case 'artifact_upload_result':
    case 'artifact_download_result':
    case 'artifact_transfer_status': {
      appendLog(view, `── 附件事件 ${event.type}：${String(payload['name'] ?? payload['artifactId'] ?? '')} ──`, 'sys', event.at);
      return;
    }
    default: {
      const summary = JSON.stringify(payload);
      appendLog(view, `── ${event.type} ${summary.length > 240 ? `${summary.slice(0, 240)}…` : summary} ──`, 'sys', event.at);
    }
  }
}

function appendLog(view: TaskView, text: string, kind: 'stdout' | 'stderr' | 'note' | 'sys', at: string): void {
  const stick = view.logs.scrollHeight - view.logs.scrollTop - view.logs.clientHeight < 80;
  const line = h(
    'span',
    { class: `log-line ${kind}` },
    h('span', { class: 't' }, clock(at)),
    stripAnsi(text),
  );
  view.logs.appendChild(line);
  view.logLines += 1;
  while (view.logLines > 4000 && view.logs.firstChild) {
    view.logs.removeChild(view.logs.firstChild);
    view.logLines -= 1;
  }
  if (stick || view.autoscroll) scrollLogs(view.logs, false);
}

function scrollLogs(node: HTMLElement, force: boolean): void {
  if (force) node.scrollTop = node.scrollHeight;
}

function appendStep(view: TaskView, payload: Record<string, unknown>): void {
  const stateValue = payload['state'] === 'finished' ? 'finished' : 'started';
  const ok = payload['ok'];
  const stateClass = stateValue === 'started' ? 'run' : ok === false ? 'fail' : 'ok';
  const stateLabel = stateValue === 'started' ? '执行中' : ok === false ? '失败' : '完成';
  view.steps.appendChild(
    h(
      'div',
      { class: 'step' },
      h('span', { class: 'idx' }, String(payload['seq'] ?? '—')),
      h(
        'div',
        {},
        h('div', { class: 'action' }, String(payload['action'] ?? 'step')),
        typeof payload['label'] === 'string' ? h('div', { class: 'label' }, payload['label']) : null,
      ),
      h('span', { class: `state ${stateClass}` }, stateLabel),
    ),
  );
  while (view.steps.childElementCount > 500 && view.steps.firstChild) view.steps.removeChild(view.steps.firstChild);
}

function appendMessage(view: TaskView, payload: Record<string, unknown>): void {
  const role = typeof payload['role'] === 'string' ? payload['role'] : 'agent';
  const text = typeof payload['text'] === 'string' ? payload['text'] : '';
  if (!text) return;
  view.messages.appendChild(
    h('div', { class: 'msg' }, h('div', { class: 'who' }, `${role} · ${payload['state'] === 'delta' ? '流式' : '完成'}`), text),
  );
  while (view.messages.childElementCount > 200 && view.messages.firstChild) view.messages.removeChild(view.messages.firstChild);
}

async function renderProjectsPage(options: { preserveScroll?: boolean } = {}): Promise<void> {
  const preserveScroll = options.preserveScroll === true;
  const finish = (page: HTMLElement): void => {
    const scrollY = preserveScroll ? window.scrollY : 0;
    content.replaceChildren(page);
    if (preserveScroll) requestAnimationFrame(() => window.scrollTo(0, scrollY));
  };
  let projects: Project[] = [];
  try {
    projects = (await api.projects()).projects;
  } catch (error) {
    handleError(error);
  }
  const page = h('div', { class: 'page' });
  page.appendChild(
    h(
      'div',
      { class: 'page-head' },
      h(
        'div',
        { class: 'titles' },
        h('div', { class: 'kicker' }, '项目管理'),
        h('h1', {}, 'OPC 项目'),
        h('div', { class: 'sub' }, '项目是平台侧概念：绑定设备 + 绝对 cwd + 默认 Agent；下发时仍然走原 run_task。'),
      ),
      h(
        'div',
        { class: 'actions' },
        h('button', { class: 'btn primary', type: 'button', onclick: () => openProjectModal() }, '新建项目'),
      ),
    ),
  );

  if (projects.length === 0) {
    page.appendChild(
      h(
        'div',
        { class: 'panel' },
        h(
          'div',
          { class: 'empty' },
          h('div', { class: 'big' }, '还没有项目'),
          h(
            'div',
            {},
            '设备连接后会自动扫描；路径存在的项目会自动导入，路径已不存在的旧记录保留为候选。也可以手动新建。',
          ),
        ),
      ),
    );
    finish(page);
    return;
  }

  const deviceById = new Map(state.devices.map((device) => [device.deviceId, device]));
  page.appendChild(
    h(
      'div',
      { class: 'panel' },
      h('div', { class: 'panel-head' }, h('span', { class: 'title' }, '全部项目'), h('span', { class: 'hint' }, `${projects.length} 个`)),
      h(
        'div',
        { class: 'table-wrap' },
        h(
          'table',
          {},
          h(
            'thead',
            {},
            h('tr', {}, h('th', {}, '名称'), h('th', {}, '设备'), h('th', {}, 'cwd'), h('th', {}, '默认 Agent'), h('th', {}, '来源'), h('th', {}, '更新'), h('th', {}, '')),
          ),
          h(
            'tbody',
            {},
            ...projects.map((project) => {
              const device = deviceById.get(project.deviceId);
              const projectHref = `#/project/${encodeURIComponent(project.id)}`;
              return h(
                'tr',
                {
                  class: 'clickable',
                  onclick: (event: Event) => {
                    const target = event.target;
                    if (target instanceof Element && target.closest('a,button')) return;
                    window.location.hash = projectHref;
                  },
                },
                h(
                  'td',
                  {},
                  h('div', {}, h('a', { href: projectHref }, project.name)),
                  project.description ? h('div', { class: 'small muted' }, project.description) : null,
                ),
                h(
                  'td',
                  {},
                  device
                    ? h('a', { href: `#/device/${encodeURIComponent(device.deviceId)}` }, device.hostname)
                    : h('span', { class: 'mono muted' }, shortId(project.deviceId)),
                  h('div', {}, badge(device?.online ? '在线' : '离线', device?.online ? 'success' : 'offline')),
                ),
                h('td', { class: 'mono small' }, project.cwd),
                h('td', {}, project.defaultAgent ?? '—'),
                h('td', { class: 'small muted' }, project.source),
                h('td', { class: 'small muted nowrap' }, relative(project.updatedAt)),
                h(
                  'td',
                  {},
                  h(
                    'div',
                    { class: 'actions', onclick: (event: Event) => event.stopPropagation() },
                    h(
                      'button',
                      {
                        class: 'btn small',
                        type: 'button',
                        disabled: !device?.online,
                        onclick: () => {
                          if (device) {
                            openDispatchModal(device, {
                              cwd: project.cwd,
                              ...(project.defaultAgent ? { agentType: project.defaultAgent } : {}),
                            });
                          }
                        },
                      },
                      '下发',
                    ),
                    h('button', { class: 'btn small ghost', type: 'button', onclick: () => openProjectModal(project) }, '编辑'),
                    h(
                      'button',
                      {
                        class: 'btn small danger',
                        type: 'button',
                        onclick: async () => {
                          if (!window.confirm(`删除项目 ${project.name}？`)) return;
                          try {
                            await api.deleteProject(project.id);
                            notify('项目已删除', 'ok');
                            void refreshOverviewOnly();
                            await renderProjectsPage();
                          } catch (error) {
                            handleError(error);
                          }
                        },
                      },
                      '删除',
                    ),
                  ),
                ),
              );
            }),
          ),
        ),
      ),
    ),
  );
  finish(page);
}

async function renderProjectPage(
  projectId: string,
  options: { preserveScroll?: boolean } = {},
): Promise<void> {
  const preserveScroll = options.preserveScroll === true;
  if (!preserveScroll) {
    content.replaceChildren(h('div', { class: 'skeleton' }, h('span', { class: 'spinner' }), '加载项目…'));
  }
  let detail: ProjectDetail;
  try {
    detail = await api.projectDetail(projectId);
  } catch (error) {
    handleError(error);
    if (preserveScroll) return;
    content.replaceChildren(
      h(
        'div',
        { class: 'page' },
        h('div', { class: 'panel' }, h('div', { class: 'empty' }, '项目不存在或已被删除')),
      ),
    );
    return;
  }
  const scrollY = preserveScroll ? window.scrollY : 0;
  const { project, device, tasks } = detail;
  const page = h('div', { class: 'page' });
  const deviceHref = device
    ? `#/device/${encodeURIComponent(device.deviceId)}`
    : '#/projects';
  const deviceLabel = device?.hostname || shortId(project.deviceId);

  page.appendChild(
    h(
      'div',
      { class: 'page-head' },
      h(
        'div',
        { class: 'titles' },
        h('div', { class: 'kicker' }, h('a', { href: '#/projects' }, '← 项目管理')),
        h('h1', {}, project.name),
        h('div', { class: 'sub' }, `${deviceLabel} · ${project.cwd}`),
      ),
      h(
        'div',
        { class: 'actions' },
        h(
          'button',
          {
            class: 'btn primary',
            type: 'button',
            disabled: !device?.online || !device || device.agents.length === 0,
            onclick: () => {
              if (!device) return;
              openDispatchModal(device, {
                cwd: project.cwd,
                ...(project.defaultAgent ? { agentType: project.defaultAgent } : {}),
              });
            },
          },
          '下发任务',
        ),
        h(
          'button',
          {
            class: 'btn ghost',
            type: 'button',
            onclick: () => openProjectModal(project),
          },
          '编辑',
        ),
        h(
          'button',
          {
            class: 'btn danger',
            type: 'button',
            onclick: async () => {
              if (!window.confirm(`删除项目 ${project.name}？`)) return;
              try {
                await api.deleteProject(project.id);
                notify('项目已删除', 'ok');
                void refreshOverviewOnly();
                window.location.hash = '#/projects';
              } catch (error) {
                handleError(error);
              }
            },
          },
          '删除',
        ),
      ),
    ),
  );

  page.appendChild(
    h(
      'div',
      { class: 'grid cols-4' },
      statCard(
        '设备状态',
        device ? (device.online ? '在线' : '离线') : '设备不存在',
        device?.online ? 'ok' : 'warn',
        device ? `${device.hostname} · ${platformLabel(device.platform)}` : '项目关联的设备记录不存在',
      ),
      statCard('最近任务', String(tasks.length), '', '按 cwd 过滤，最多 50 条'),
      statCard(
        '最后使用',
        project.lastSeenAt ? relative(project.lastSeenAt) : '—',
        '',
        '来自设备扫描或任务记录',
      ),
      statCard('来源', project.source, '', `更新于 ${relative(project.updatedAt)}`),
    ),
  );

  page.appendChild(
    h(
      'div',
      { class: 'panel' },
      h('div', { class: 'panel-head' }, h('span', { class: 'title' }, '项目信息')),
      h(
        'div',
        { class: 'panel-body' },
        h(
          'div',
          { class: 'kv-grid' },
          kv('项目 ID', project.id),
          h(
            'div',
            { class: 'kv-item' },
            h('div', { class: 'k' }, '所属设备'),
            h(
              'div',
              { class: 'v' },
              device
                ? h('a', { href: deviceHref }, device.hostname || shortId(device.deviceId))
                : h('span', { class: 'muted' }, shortId(project.deviceId)),
            ),
          ),
          kv('cwd', project.cwd),
          kv('默认 Agent', project.defaultAgent ?? '—'),
          kv('创建', relative(project.createdAt)),
          kv('更新', relative(project.updatedAt)),
        ),
        project.description
          ? h('div', { class: 'notice', style: { marginTop: '12px' } }, project.description)
          : null,
      ),
    ),
  );

  page.appendChild(
    h(
      'div',
      { class: 'panel' },
      h('div', { class: 'panel-head' }, h('span', { class: 'title' }, '所属设备')),
      h(
        'div',
        { class: 'panel-body' },
        device
          ? h(
              'div',
              { class: 'kv-grid' },
              h(
                'div',
                { class: 'kv-item' },
                h('div', { class: 'k' }, '状态'),
                h(
                  'div',
                  { class: 'v' },
                  badge(device.online ? '在线' : '离线', device.online ? 'success' : 'offline'),
                ),
              ),
              kv('主机', device.hostname),
              kv('平台', platformLabel(device.platform)),
              kv('Bridge', device.cliVersion),
              kv('最后心跳', relative(device.lastSeenAt)),
              kv('Agent', `${device.agents.filter((agent) => agent.status === 'ready').length}/${device.agents.length} 可用`),
              h('div', { class: 'kv-item' }, h('div', { class: 'k' }, '详情'), h('div', { class: 'v' }, h('a', { href: deviceHref }, '设备详情 →'))),
            )
          : h('div', { class: 'empty' }, '项目关联的设备不存在'),
      ),
    ),
  );

  const capabilitySlot = h('div', { class: 'panel' }, h('div', { class: 'panel-body' }, h('div', { class: 'muted small' }, '加载项目能力…')));
  page.appendChild(capabilitySlot);

  page.appendChild(
    h(
      'div',
      { class: 'panel' },
      h(
        'div',
        { class: 'panel-head' },
        h('span', { class: 'title' }, '最近任务'),
        h('span', { class: 'hint' }, '同一设备 + 同一 cwd'),
      ),
      tasks.length === 0
        ? h('div', { class: 'empty' }, '这个项目还没有任务')
        : h('div', { class: 'table-wrap' }, taskTable(tasks, false)),
    ),
  );

  content.replaceChildren(page);
  if (preserveScroll) requestAnimationFrame(() => window.scrollTo(0, scrollY));
  void loadProjectCapabilities(project, device, capabilitySlot);
}

async function loadProjectCapabilities(
  project: Project,
  device: Device | null,
  slot: HTMLElement,
): Promise<void> {
  if (!device?.online) {
    slot.replaceChildren(
      h('div', { class: 'panel-head' }, h('span', { class: 'title' }, '项目能力')),
      h('div', { class: 'panel-body' }, h('div', { class: 'empty' }, '设备当前离线，无法检测项目能力。')),
    );
    return;
  }
  slot.replaceChildren(
    h('div', { class: 'panel-head' }, h('span', { class: 'title' }, '项目能力')),
    h('div', { class: 'panel-body' }, h('div', { class: 'muted small' }, '检测中…')),
  );
  try {
    const [profileResponse, capabilityResponse] = await Promise.all([
      api.projectProfile(project.id),
      api.projectCapabilities(project.id),
    ]);
    if (!slot.isConnected) return;
    renderProjectCapabilityPanel(slot, project, device, profileResponse.profile, capabilityResponse.status);
  } catch (error) {
    if (!slot.isConnected) return;
    slot.replaceChildren(
      h('div', { class: 'panel-head' }, h('span', { class: 'title' }, '项目能力')),
      h(
        'div',
        { class: 'panel-body' },
        h('div', { class: 'notice bad' }, error instanceof Error ? error.message : String(error)),
        h(
          'button',
          { class: 'btn ghost small', type: 'button', onclick: () => void loadProjectCapabilities(project, device, slot) },
          '重试',
        ),
      ),
    );
  }
}

function renderProjectCapabilityPanel(
  slot: HTMLElement,
  project: Project,
  device: Device,
  profile: ProjectProfileReport,
  status: ProjectCapabilityStatus,
): void {
  const installed = record(status.installed);
  const installedCapabilities = Array.isArray(installed?.['capabilities'])
    ? installed['capabilities'].filter((item): item is string => typeof item === 'string')
    : [];
  const installedSkillIds = new Set(
    installedCapabilities
      .filter((entry) => entry.startsWith('skills/'))
      .map((entry) => entry.split('/').at(-1) ?? entry),
  );
  const recommended = profile.recommended.capabilities;
  const missing = recommended.filter((id) => !installedSkillIds.has(id));
  const localeSelect = h(
    'select',
    { class: 'btn small', style: { width: 'auto' } },
    h('option', { value: 'zh-cn' }, '中文 skills'),
    h('option', { value: 'en' }, 'English skills'),
  ) as HTMLSelectElement;
  const preferredLocale =
    profile.overrides?.locale ??
    (typeof installed?.['locale'] === 'string' ? installed['locale'] : 'zh-cn');
  localeSelect.value = preferredLocale === 'en' ? 'en' : 'zh-cn';

  const installButton = h(
    'button',
    { class: 'btn primary small', type: 'button', disabled: profile.profile === null },
    '安装推荐能力',
  ) as HTMLButtonElement;
  installButton.addEventListener('click', () => {
    const caps = profile.recommended.capabilities;
    if (caps.length === 0) return;
    const ref = state.capabilityConfig?.capability.ref || window.prompt('能力包 ref', 'dev') || '';
    if (!ref) return;
    const commit =
      state.capabilityConfig?.capability.commit || window.prompt('固定 commit（40 位）', '') || '';
    if (!commit) return;
    if (
      !window.confirm(
        `为项目 ${project.name} 安装能力？\nprofile=${profile.recommended.profile}\nlocale=${localeSelect.value}\ncapabilities=${caps.join(', ')}\n\n高风险安装会进入审批队列。`,
      )
    ) {
      return;
    }
    void (async () => {
      try {
        const response = await api.installProjectCapabilities(project.id, {
          ref,
          commit,
          capabilities: caps,
          locale: localeSelect.value === 'en' ? 'en' : 'zh-cn',
          targets: 'auto',
        });
        notify(
          response.request.status === 'awaiting_approval'
            ? '安装请求已进入审批队列'
            : '安装请求已提交',
          'ok',
        );
        void loadProjectCapabilities(project, device, slot);
      } catch (error) {
        handleError(error);
      }
    })();
  });

  const body = h(
    'div',
    { class: 'panel-body' },
    h(
      'div',
      { class: 'kv-grid' },
      kv('项目类型', profile.profile ?? '未识别'),
      kv('置信度', profile.confidence.toFixed(2)),
      kv('推荐 profile', profile.recommended.profile),
      kv('已安装', installedCapabilities.length > 0 ? `${installedCapabilities.length} 项` : '未安装'),
    ),
    h('div', { class: 'chips', style: { marginTop: '12px' } },
      ...recommended.map((id) =>
        h(
          'span',
          { class: `chip ${installedSkillIds.has(id) ? 'on' : ''}` },
          `${installedSkillIds.has(id) ? '✓ ' : ''}${id}`,
        ),
      ),
    ),
    profile.recommended.optionalCapabilities.length > 0
      ? h('div', { class: 'hint', style: { marginTop: '8px' } }, `可选：${profile.recommended.optionalCapabilities.join('、')}`)
      : null,
    profile.reasons.length > 0
      ? h('div', { class: 'hint', style: { marginTop: '8px' } }, `检测依据：${profile.reasons.join('；')}`)
      : null,
    missing.length > 0
      ? h('div', { class: 'notice warn', style: { marginTop: '10px' } }, `尚未安装：${missing.join('、')}`)
      : h('div', { class: 'notice', style: { marginTop: '10px' } }, '推荐能力已安装。'),
    h(
      'div',
      { class: 'interaction-actions', style: { marginTop: '12px' } },
      installButton,
      localeSelect,
      h(
        'button',
        { class: 'btn ghost small', type: 'button', onclick: () => void loadProjectCapabilities(project, device, slot) },
        '重新检测',
      ),
      h(
        'a',
        { class: 'btn ghost small', href: `#/device/${encodeURIComponent(device.deviceId)}` },
        '设备维护/审批 →',
      ),
    ),
  );
  slot.replaceChildren(
    h('div', { class: 'panel-head' }, h('span', { class: 'title' }, '项目能力'), h('span', { class: 'hint' }, '检测只读；安装进入设备审批')),
    body,
  );
}

function openProjectModal(project?: Project): void {
  const devices = state.devices;
  if (devices.length === 0) {
    notify('还没有设备，无法创建项目', 'bad');
    return;
  }
  const deviceSelect = h(
    'select',
    { name: 'deviceId', disabled: Boolean(project) },
    ...devices.map((device) => h('option', { value: device.deviceId }, `${device.hostname} (${device.deviceId})`)),
  ) as HTMLSelectElement;
  if (project) deviceSelect.value = project.deviceId;
  const nameInput = h('input', { name: 'name', value: project?.name ?? '', placeholder: '项目名' });
  const cwdInput = h('input', { name: 'cwd', value: project?.cwd ?? '', placeholder: '/home/you/project', required: true });
  const agentInput = h('input', {
    name: 'defaultAgent',
    value: project?.defaultAgent ?? '',
    placeholder: '例如 codebuddy-cli',
  });
  const descriptionInput = h('textarea', {
    name: 'description',
    placeholder: '可选说明',
  }) as HTMLTextAreaElement;
  if (project?.description) descriptionInput.value = project.description;
  const form = h(
    'form',
    { class: 'modal-body', id: 'project-form' },
    h(
      'div',
      { class: 'form-row' },
      h('div', { class: 'field' }, h('label', {}, '设备'), deviceSelect),
      h('div', { class: 'field' }, h('label', {}, '项目名'), nameInput),
    ),
    h('div', { class: 'field' }, h('label', {}, 'cwd'), cwdInput, h('div', { class: 'hint' }, '设备上的绝对路径；仍受 bridge allowed_cwd 限制。')),
    h('div', { class: 'field' }, h('label', {}, '默认 Agent'), agentInput),
    h('div', { class: 'field' }, h('label', {}, '说明'), descriptionInput),
  ) as HTMLFormElement;
  openModal(project ? `编辑项目 · ${project.name}` : '新建项目', form, async () => {
    const data = new FormData(form);
    if (project) {
      await api.updateProject(project.id, {
        name: String(data.get('name') ?? '').trim(),
        cwd: String(data.get('cwd') ?? '').trim(),
        defaultAgent: String(data.get('defaultAgent') ?? '').trim() || null,
        description: String(data.get('description') ?? '').trim() || null,
      });
    } else {
      await api.createProject({
        deviceId: String(data.get('deviceId') ?? ''),
        cwd: String(data.get('cwd') ?? '').trim(),
        ...(String(data.get('name') ?? '').trim() ? { name: String(data.get('name')).trim() } : {}),
        ...(String(data.get('defaultAgent') ?? '').trim()
          ? { defaultAgent: String(data.get('defaultAgent')).trim() }
          : {}),
        ...(String(data.get('description') ?? '').trim()
          ? { description: String(data.get('description')).trim() }
          : {}),
      });
    }
    closeModal();
    notify(project ? '项目已更新' : '项目已创建', 'ok');
    void refreshOverviewOnly();
    const current = route();
    if (current.name === 'projects') {
      await renderProjectsPage({ preserveScroll: true });
    } else if (current.name === 'project') {
      await renderProjectPage(current.id, { preserveScroll: true });
    } else {
      await refreshAll(true);
    }
  });
}

/* ------------------------------- dispatch ------------------------------- */

function openDispatchModal(
  device: Device,
  preset: { cwd?: string; agentType?: string } = {},
): void {
  const readyAgents = device.agents.filter((agent) => agent.status === 'ready');
  const hasPermissionMode = device.capabilities.includes('permission-mode');
  const hasMultiTurn = device.capabilities.includes('session-multi-turn');
  const hasInteraction =
    device.capabilities.includes('task-interaction') && device.execution?.interactionEnabled === true;

  const agentSelect = agentOptions(device, preset.agentType);
  const cwdInput = h('input', {
    name: 'cwd',
    value: preset.cwd ?? '',
    placeholder: device.platform === 'win32' ? 'C:\\path\\to\\repo' : '/path/to/repo',
    required: true,
  });
  const promptInput = h('textarea', { name: 'prompt', placeholder: '要交给 Agent 的任务描述' });
  const argsInput = h('textarea', { name: 'args', placeholder: '每行一个参数，例如：\n--version' });
  const timeoutInput = h('input', { name: 'timeoutMs', type: 'number', min: '1', placeholder: '600000' });
  const fullOption = h('option', { value: 'full', disabled: !hasPermissionMode }, 'full（需要 bridge 声明 permission-mode）') as HTMLOptionElement;
  const permissionSelect = h(
    'select',
    { name: 'permissionMode' },
    h('option', { value: 'default' }, 'default（由本机策略决定）'),
    fullOption,
  ) as HTMLSelectElement;
  const sessionSelect = h(
    'select',
    { name: 'sessionMode' },
    h('option', { value: 'task' }, 'task（一次性）'),
    h('option', { value: 'conversation', disabled: !hasMultiTurn }, 'conversation（多轮，需要 session-multi-turn）'),
  );
  const captureDiff = h('input', { type: 'checkbox', name: 'captureDiff' }) as HTMLInputElement;
  const allowInteractive = h('input', {
    type: 'checkbox',
    name: 'allowInteractive',
    disabled: !hasInteraction,
  }) as HTMLInputElement;
  const interactionHint = h(
    'div',
    { class: 'hint' },
    hasInteraction
      ? '交互走 ACP 通道；headless 不会产生权限/表单选项。'
      : '该 bridge 未开启交互（interaction_enabled=false）或未声明 task-interaction。',
  );
  allowInteractive.addEventListener('change', () => {
    if (allowInteractive.checked) {
      permissionSelect.value = 'default';
      fullOption.disabled = true;
    } else {
      fullOption.disabled = !hasPermissionMode;
    }
  });
  permissionSelect.addEventListener('change', () => {
    if (permissionSelect.value === 'full') {
      allowInteractive.checked = false;
      allowInteractive.disabled = true;
    } else if (hasInteraction) {
      allowInteractive.disabled = false;
    }
  });
  const requestedBy = h('input', { name: 'requestedBy', placeholder: '例如 svc:repair-orchestrator' });
  const purpose = h('input', { name: 'purpose', placeholder: '例如 repair / test' });

  const form = h(
    'form',
    { class: 'modal-body', id: 'dispatch-form' },
    // 下方字段均为原生控件；此处保留 FormData 兼容的表单元素。
  ) as HTMLFormElement;
  form.append(

    h(
      'div',
      { class: 'form-row' },
      h('div', { class: 'field' }, h('label', {}, 'Agent'), agentSelect),
      h('div', { class: 'field' }, h('label', {}, '工作目录 cwd'), cwdInput),
    ),
    h('div', { class: 'field' }, h('label', {}, 'Prompt'), promptInput),
    h(
      'div',
      { class: 'field' },
      h('label', {}, '参数（每行一个，不经 shell）'),
      argsInput,
      h('div', { class: 'hint' }, '传空表示使用适配器默认模板；参数以数组下发，绝不会拼接成 shell 字符串。'),
    ),
    h(
      'div',
      { class: 'form-row' },
      h('div', { class: 'field' }, h('label', {}, '超时 ms'), timeoutInput, h('div', { class: 'hint' }, '从入队开始计时，缺省 10 分钟')),
      h(
        'div',
        { class: 'field' },
        h('label', {}, '权限模式'),
        permissionSelect,
        h('div', { class: 'hint' }, hasPermissionMode ? 'full 仍需本机策略与工具映射允许' : '该 bridge 未声明 permission-mode'),
      ),
    ),
    h(
      'div',
      { class: 'form-row' },
      h(
        'div',
        { class: 'field' },
        h('label', {}, '会话模式'),
        sessionSelect,
        h('div', { class: 'hint' }, hasMultiTurn ? '多轮需要 Agent 支持续接' : '该 bridge 未声明 session-multi-turn'),
      ),
      h(
        'div',
        { class: 'field' },
        h('label', {}, '服务身份（可选）'),
        requestedBy,
        h('div', { class: 'hint' }, '透传到终端任务回显，便于审计'),
      ),
    ),
    h('div', { class: 'form-row' }, h('div', { class: 'field' }, h('label', {}, '用途 purpose'), purpose)),
    h(
      'div',
      { style: { display: 'flex', gap: '20px', flexWrap: 'wrap' } },
      h('label', { class: 'check' }, captureDiff, '回传 unified diff'),
      h('label', { class: 'check' }, allowInteractive, '允许交互'),
    ),
    interactionHint,
  );

  openModal(`下发任务 · ${device.hostname}`, form, async () => {
    const data = new FormData(form);
    const args = String(data.get('args') ?? '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const timeoutRaw = String(data.get('timeoutMs') ?? '').trim();
    const input: DispatchInput = {
      deviceId: device.deviceId,
      agentType: String(data.get('agentType') ?? ''),
      cwd: String(data.get('cwd') ?? '').trim(),
      ...(String(data.get('prompt') ?? '').trim() ? { prompt: String(data.get('prompt')).trim() } : {}),
      ...(args.length > 0 ? { args } : {}),
      ...(timeoutRaw ? { timeoutMs: Number(timeoutRaw) } : {}),
      captureDiff: captureDiff.checked,
      allowInteractive: allowInteractive.checked,
      sessionMode: String(data.get('sessionMode') ?? 'task') as 'task' | 'conversation',
      permissionMode: String(data.get('permissionMode') ?? 'default') as 'default' | 'full',
      ...(String(data.get('requestedBy') ?? '').trim() ? { requestedBy: String(data.get('requestedBy')).trim() } : {}),
      ...(String(data.get('purpose') ?? '').trim() ? { purpose: String(data.get('purpose')).trim() } : {}),
    };
    if (!input.cwd) throw new Error('cwd 不能为空');
    if (input.allowInteractive && !input.prompt) throw new Error('开启交互需要填写 Prompt');
    const task = await api.createTask(input);
    closeModal();
    notify(`任务已下发：${shortId(task.taskId)}`, 'ok');
    window.location.hash = `#/task/${encodeURIComponent(task.taskId)}`;
  });
}

function openModal(title: string, form: HTMLFormElement, onSubmit: () => Promise<void>): void {
  clear(modalRoot);
  if (!form.id) form.id = 'modal-form';
  const submitButton = h('button', { class: 'btn primary', type: 'submit', form: form.id }, '下发') as HTMLButtonElement;
  const errorSlot = h('div', { class: 'notice bad', hidden: true });
  form.appendChild(errorSlot);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void (async () => {
      submitButton.disabled = true;
      errorSlot.hidden = true;
      try {
        await onSubmit();
      } catch (error) {
        errorSlot.hidden = false;
        errorSlot.textContent =
          error instanceof ApiError
            ? `${errorHint(error.code) ?? error.message}（${error.code}）`
            : (error as Error).message;
      } finally {
        submitButton.disabled = false;
      }
    })();
  });
  const modal = h(
    'div',
    { class: 'modal' },
    h(
      'div',
      { class: 'modal-head' },
      h('h2', {}, title),
      h('button', { class: 'btn ghost small', type: 'button', onclick: closeModal }, '关闭'),
    ),
    form,
    h(
      'div',
      { class: 'modal-foot' },
      h('button', { class: 'btn', type: 'button', onclick: closeModal }, '取消'),
      submitButton,
    ),
  );
  const backdrop = h(
    'div',
    {
      class: 'modal-backdrop',
      onclick: (event: Event) => {
        if (event.target === backdrop) closeModal();
      },
    },
    modal,
  );
  modalRoot.appendChild(backdrop);
  const firstInput = form.querySelector<HTMLElement>('select, input, textarea');
  firstInput?.focus();
}

function closeModal(): void {
  clear(modalRoot);
}

/* --------------------------------- SSE --------------------------------- */

function refreshProjectPages(): void {
  const current = route();
  if (current.name === 'projects') {
    void renderProjectsPage({ preserveScroll: true });
    return;
  }
  if (current.name === 'project') {
    void renderProjectPage(current.id, { preserveScroll: true });
  }
}

function scheduleOverviewRefresh(): void {
  if (overviewRefreshTimer) window.clearTimeout(overviewRefreshTimer);
  overviewRefreshTimer = window.setTimeout(() => {
    // 即使不在设备页，顶部统计也应该跟着项目/设备变化更新。
    void refreshOverviewOnly();
  }, 800);
}

function scheduleDeviceRefresh(deviceId: string): void {
  const current = route();
  if (current.name !== 'device' || current.id !== deviceId) return;
  if (deviceRefreshTimer) window.clearTimeout(deviceRefreshTimer);
  deviceRefreshTimer = window.setTimeout(() => {
    const now = route();
    if (now.name === 'device' && now.id === deviceId) {
      void renderDevicePage(deviceId, { preserveScroll: true });
    }
  }, 600);
}

function connectSse(): void {
  source?.close();
  state.sse = 'connecting';
  renderSse();
  source = new EventSource(eventsUrl());
  source.onopen = () => {
    state.sse = 'live';
    renderSse();
  };
  source.onerror = () => {
    state.sse = 'offline';
    renderSse();
  };
  source.addEventListener('snapshot', (event) => {
    const data = parseEventData(event);
    if (!data) return;
    const overview = data['overview'];
    const devices = data['devices'];
    if (overview && typeof overview === 'object') state.overview = overview as Overview;
    if (Array.isArray(devices)) state.devices = devices as Device[];
    renderChrome();
  });
  source.addEventListener('device', (event) => {
    const data = parseEventData(event);
    if (!data) return;
    const device = data as unknown as Device;
    if (!device.deviceId) return;
    const index = state.devices.findIndex((item) => item.deviceId === device.deviceId);
    if (index >= 0) state.devices[index] = device;
    else state.devices.push(device);
    renderChrome();
    const current = route();
    if (current.name === 'device' && current.id === device.deviceId) {
      scheduleDeviceRefresh(device.deviceId);
    }
    if (overviewRefreshTimer) window.clearTimeout(overviewRefreshTimer);
    overviewRefreshTimer = window.setTimeout(() => {
      if (route().name === 'overview') void refreshOverviewOnly();
    }, 800);
  });
  source.addEventListener('capability', (event) => {
    const data = parseEventData(event);
    if (!data) return;
    const deviceId = typeof data['deviceId'] === 'string' ? data['deviceId'] : null;
    if (deviceId) scheduleDeviceRefresh(deviceId);
  });
  source.addEventListener('project.candidate', (event) => {
    const data = parseEventData(event);
    if (!data) return;
    const deviceId = typeof data['deviceId'] === 'string' ? data['deviceId'] : null;
    if (deviceId) scheduleDeviceRefresh(deviceId);
    refreshProjectPages();
    scheduleOverviewRefresh();
  });
  source.addEventListener('project.candidates', (event) => {
    const data = parseEventData(event);
    if (!data) return;
    const deviceId = typeof data['deviceId'] === 'string' ? data['deviceId'] : null;
    if (deviceId) scheduleDeviceRefresh(deviceId);
    refreshProjectPages();
    scheduleOverviewRefresh();
  });
  source.addEventListener('task', (event) => {
    const data = parseEventData(event);
    if (!data) return;
    const task = data as unknown as Task;
    if (state.taskView?.detail.task.taskId === task.taskId) {
      state.taskView.detail.task = task;
      updateTaskSlots(task);
    }
    if (overviewRefreshTimer) window.clearTimeout(overviewRefreshTimer);
    overviewRefreshTimer = window.setTimeout(() => {
      if (route().name === 'overview') void refreshOverviewOnly();
    }, 800);
  });
  source.addEventListener('task.event', (event) => {
    const data = parseEventData(event);
    if (!data) return;
    const taskId = data['taskId'];
    const item = data['event'];
    const view = state.taskView;
    if (!view || taskId !== view.detail.task.taskId || !item || typeof item !== 'object') return;
    const taskEvent = item as TaskEvent;
    if (taskEvent.id <= view.lastEventId) return;
    appendTaskEvent(view, taskEvent);
    view.lastEventId = taskEvent.id;
  });
  source.addEventListener('interaction', (event) => {
    const data = parseEventData(event);
    if (!data) return;
    const taskId = typeof data['taskId'] === 'string' ? data['taskId'] : null;
    const view = state.taskView;
    if (!taskId || !view || taskId !== view.detail.task.taskId) return;
    void refreshTask(taskId);
  });
}

function parseEventData(event: Event): Record<string, unknown> | null {
  const data = (event as MessageEvent<string>).data;
  try {
    const parsed: unknown = JSON.parse(data);
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

async function refreshOverviewOnly(): Promise<void> {
  try {
    const [overview, devices] = await Promise.all([api.overview(), api.devices()]);
    state.overview = overview;
    state.devices = devices.devices;
    renderChrome();
    if (route().name === 'overview') await renderOverview();
  } catch (error) {
    handleError(error);
  }
}

boot();
