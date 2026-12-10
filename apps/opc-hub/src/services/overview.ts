import type { Config } from '../config.js';
import type { Store } from '../store/database.js';
import type { DeviceService } from './devices.js';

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

export function buildOverview(options: {
  store: Store;
  devices: DeviceService;
  config: Config;
  wsConnections: number;
  startedAt: number;
}): Overview {
  const list = options.devices.list();
  const online = list.filter((device) => device.online);
  const onlineDeviceIds = new Set(online.map((device) => device.deviceId));
  const projectList = options.store.listProjects();
  const capacity = online.reduce(
    (acc, device) => {
      acc.running += device.capacity?.running ?? 0;
      acc.queued += device.capacity?.queued ?? 0;
      acc.maxTasks += device.capacity?.maxTasks ?? 0;
      acc.maxQueued += device.capacity?.maxQueued ?? 0;
      return acc;
    },
    { running: 0, queued: 0, maxTasks: 0, maxQueued: 0 },
  );
  const agents = list.reduce(
    (acc, device) => {
      acc.total += device.agents.length;
      acc.ready += device.agents.filter((agent) => agent.status === 'ready').length;
      return acc;
    },
    { ready: 0, total: 0 },
  );
  return {
    generatedAt: new Date().toISOString(),
    version: options.config.version,
    uptimeSec: Math.floor((Date.now() - options.startedAt) / 1000),
    devices: {
      total: list.length,
      online: online.length,
      stale: list.filter((device) => device.stale).length,
    },
    projects: {
      total: projectList.length,
      online: projectList.filter((project) => onlineDeviceIds.has(project.deviceId)).length,
    },
    tasks: options.store.taskCounts(),
    capacity,
    agents,
    wsConnections: options.wsConnections,
  };
}
