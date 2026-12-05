const ANSI_PATTERN = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;

export function stripAnsi(value: string): string {
  return value.replace(ANSI_PATTERN, '');
}

export function clock(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleTimeString('zh-CN', { hour12: false });
}

export function dateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('zh-CN', { hour12: false });
}

export function relative(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  const diff = Date.now() - date.getTime();
  if (diff < 5_000) return '刚刚';
  if (diff < 60_000) return `${Math.floor(diff / 1000)} 秒前`;
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  if (diff < 2_592_000_000) return `${Math.floor(diff / 86_400_000)} 天前`;
  return date.toLocaleDateString('zh-CN');
}

export function duration(startIso: string, endIso?: string | null): string {
  const start = new Date(startIso).getTime();
  const end = endIso ? new Date(endIso).getTime() : Date.now();
  if (Number.isNaN(start) || Number.isNaN(end)) return '—';
  const seconds = Math.max(0, Math.floor((end - start) / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${minutes % 60}m`;
}

export function platformLabel(platform: string): string {
  switch (platform) {
    case 'darwin':
      return 'macOS';
    case 'win32':
      return 'Windows';
    case 'linux':
      return 'Linux';
    case 'freebsd':
      return 'FreeBSD';
    default:
      return platform || '未知系统';
  }
}

export function shortId(value: string): string {
  if (value.length <= 20) return value;
  return `${value.slice(0, 12)}…${value.slice(-6)}`;
}

export interface StatusView {
  label: string;
  tone: string;
}

export function statusView(options: {
  status: string;
  phase: string | null;
  lost: boolean;
  pendingAck: boolean;
}): StatusView {
  if (options.lost) return { label: '已失联', tone: 'lost' };
  if (options.pendingAck) return { label: '等待确认', tone: 'queued' };
  if (options.phase === 'queued') return { label: '排队中', tone: 'queued' };
  if (options.phase === 'waiting_interaction') return { label: '等待交互', tone: 'waiting_interaction' };
  if (options.phase === 'waiting_user') return { label: '等待用户', tone: 'waiting_user' };
  switch (options.status) {
    case 'running':
      return { label: '运行中', tone: 'running' };
    case 'success':
      return { label: '成功', tone: 'success' };
    case 'failed':
      return { label: '失败', tone: 'failed' };
    case 'cancelled':
      return { label: '已取消', tone: 'cancelled' };
    case 'timeout':
      return { label: '超时', tone: 'timeout' };
    default:
      return { label: options.status, tone: 'offline' };
  }
}

export function deviceState(device: { online: boolean; stale: boolean }): {
  label: string;
  tone: string;
} {
  if (!device.online) return { label: '离线', tone: 'offline' };
  if (device.stale) return { label: '心跳异常', tone: 'stale' };
  return { label: '在线', tone: 'online' };
}

export function percent(value: number, total: number): number {
  if (!Number.isFinite(total) || total <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((value / total) * 100)));
}

export function bytes(value: number): string {
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / 1024 / 1024).toFixed(1)} MB`;
}

export function uptime(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
  return `${Math.floor(seconds / 86400)}d`;
}
