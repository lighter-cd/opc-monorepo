import type { Config } from '../config.js';
import type {
  AgentListItem,
  Capacity,
  ExecutionCapability,
  HelloMessage,
} from '../protocol/types.js';
import { nowIso, type DeviceRecord, type Store } from '../store/database.js';
import type { Hub } from './hub.js';

export interface DeviceView extends DeviceRecord {
  taskCounts: { running: number; total: number };
  lastAgentScanAt: string | null;
}

export class DeviceService {
  private readonly lastHeartbeatPublish = new Map<string, number>();

  constructor(
    private readonly store: Store,
    private readonly hub: Hub,
    private readonly config: Config,
  ) {}

  list(): DeviceRecord[] {
    return this.store.listDevices();
  }

  get(deviceId: string): DeviceRecord | null {
    return this.store.getDevice(deviceId);
  }

  /** WS 协议层 ping/pong：持久化 lastSeenAt，并按 30s 节流广播给看板。 */
  heartbeat(deviceId: string): void {
    const device = this.store.getDevice(deviceId);
    if (!device) return;
    const now = nowIso();
    device.lastSeenAt = now;
    this.store.saveDevice(device);
    const lastPublished = this.lastHeartbeatPublish.get(deviceId) ?? 0;
    if (Date.now() - lastPublished >= 30_000) {
      this.lastHeartbeatPublish.set(deviceId, Date.now());
      this.hub.publish('device', device);
    }
  }

  /**
   * 处理合法 hello：写入元信息并标记在线。
   * 返回 hello 之前的设备快照，供网关判断是否需要补洞。
   */
  acceptHello(deviceId: string, hello: HelloMessage): DeviceRecord {
    const existing = this.store.getDevice(deviceId);
    if (!existing) {
      throw new Error(`设备 ${deviceId} 尚未完成绑定`);
    }
    const now = nowIso();
    const device: DeviceRecord = {
      ...existing,
      hostname: hello.hostname,
      platform: hello.platform,
      cliVersion: hello.cliVersion,
      capabilities: hello.capabilities ?? [],
      plugins: hello.plugins ?? [],
      capacity: hello.capacity ?? existing.capacity,
      execution: hello.execution ?? existing.execution,
      helloAt: now,
      lastSeenAt: now,
      lastConnectedAt: now,
      online: true,
      stale: false,
    };
    this.store.saveDevice(device);
    if (hello.capacity) {
      this.writeCapacity(deviceId, {
        running: existing.capacity?.running ?? 0,
        queued: existing.capacity?.queued ?? 0,
        maxTasks: hello.capacity.maxTasks,
        maxQueued: hello.capacity.maxQueued,
      });
    }
    this.hub.publish('device', device);
    return existing;
  }

  touch(deviceId: string): void {
    const device = this.store.getDevice(deviceId);
    if (!device) return;
    const now = nowIso();
    device.lastSeenAt = now;
    this.store.saveDevice(device);
  }

  setOnline(deviceId: string, online: boolean): DeviceRecord | null {
    const device = this.store.getDevice(deviceId);
    if (!device) return null;
    const now = nowIso();
    device.online = online;
    device.stale = false;
    if (online) device.lastConnectedAt = now;
    else device.lastDisconnectedAt = now;
    this.store.saveDevice(device);
    this.hub.publish('device', device);
    return device;
  }

  setStale(deviceId: string, stale: boolean): void {
    const device = this.store.getDevice(deviceId);
    if (!device || device.stale === stale) return;
    device.stale = stale;
    this.store.saveDevice(device);
    this.hub.publish('device', device);
  }

  updateAgents(deviceId: string, agents: AgentListItem[], scannedAt: string): DeviceRecord | null {
    const device = this.store.getDevice(deviceId);
    if (!device) return null;
    device.agents = agents;
    device.scannedAt = scannedAt;
    this.store.saveDevice(device);
    this.hub.publish('device', device);
    return device;
  }

  mergeScanProgress(
    deviceId: string,
    items: AgentListItem[],
    scannedAt: string,
  ): DeviceRecord | null {
    const device = this.store.getDevice(deviceId);
    if (!device) return null;
    const merged = new Map(device.agents.map((agent) => [agent.kind, agent]));
    for (const item of items) merged.set(item.kind, item);
    device.agents = [...merged.values()];
    device.scannedAt = scannedAt;
    this.store.saveDevice(device);
    this.hub.publish('device', device);
    return device;
  }

  updateCapacity(deviceId: string, capacity: Capacity): DeviceRecord | null {
    const device = this.store.getDevice(deviceId);
    if (!device) return null;
    device.capacity = capacity;
    device.lastSeenAt = nowIso();
    this.store.saveDevice(device);
    this.writeCapacity(deviceId, capacity);
    this.hub.publish('device', device);
    this.hub.publish('capacity', { deviceId, capacity });
    return device;
  }

  updateExecution(deviceId: string, execution: ExecutionCapability): void {
    const device = this.store.getDevice(deviceId);
    if (!device) return;
    device.execution = execution;
    this.store.saveDevice(device);
    this.hub.publish('device', device);
  }

  hasCapability(device: DeviceRecord, capability: string): boolean {
    return device.capabilities.includes(capability);
  }

  findAgent(device: DeviceRecord, kind: string): AgentListItem | undefined {
    return device.agents.find((agent) => agent.kind === kind);
  }

  private writeCapacity(deviceId: string, capacity: Capacity): void {
    const running = capacity.running ?? 0;
    const queued = capacity.queued ?? 0;
    this.store.insertCapacitySample(deviceId, {
      at: nowIso(),
      running,
      queued,
      maxTasks: capacity.maxTasks,
      maxQueued: capacity.maxQueued,
    });
  }
}
