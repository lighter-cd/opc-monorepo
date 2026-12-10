import type { IncomingMessage, Server as HttpServer } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import type { Config } from '../config.js';
import { log } from '../logger.js';
import {
  asHello,
  isDeviceId,
  isRecord,
  parseUpstream,
  validateHello,
} from '../protocol/guards.js';
import {
  PROTOCOL_VERSION,
  type DownstreamMessage,
  type PluginResultMessage,
} from '../protocol/types.js';
import { nowIso, type Store } from '../store/database.js';
import { randomId, sha256Hex } from '../util/ids.js';
import type { DeviceService } from '../services/devices.js';
import type { Hub } from '../services/hub.js';
import type { IngestService } from '../services/ingest.js';
import type { MaintenanceService } from '../services/maintenance.js';
import type { DownstreamSender, TaskService } from '../services/tasks.js';

const WS_PATH = '/api/bridge/ws';
const HELLO_TIMEOUT_MS = 10_000;
const SERVER_PING_MS = 30_000;
const SWEEP_MS = 5_000;
const MAX_MALFORMED = 5;

interface BridgeSession {
  ws: WebSocket;
  deviceId: string;
  connectionId: string;
  remoteAddr: string | null;
  connectedAt: string;
  lastSeen: number;
  helloReceived: boolean;
  replaced: boolean;
  malformed: number;
  helloTimer: NodeJS.Timeout | null;
  pingTimer: NodeJS.Timeout | null;
}

function writeHttp(socket: Duplex, status: number, statusText: string, body: string): void {
  socket.write(
    `HTTP/1.1 ${status} ${statusText}\r\nConnection: close\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`,
  );
  socket.destroy();
}

export class WsGateway implements DownstreamSender {
  private readonly wss = new WebSocketServer({ noServer: true });
  private readonly sessions = new Map<string, BridgeSession>();
  private sweepTimer: NodeJS.Timeout | null = null;
  private closing = false;

  constructor(
    private readonly config: Config,
    private readonly store: Store,
    private readonly devices: DeviceService,
    private readonly tasks: TaskService,
    private readonly ingest: IngestService,
    private readonly maintenance: MaintenanceService,
    private readonly hub: Hub,
  ) {}

  attach(server: HttpServer): void {
    server.on('upgrade', (req, socket, head) => this.onUpgrade(req, socket, head));
    this.tasks.setSender(this);
    this.maintenance.setSender(this);
    this.sweepTimer = setInterval(() => this.sweep(), SWEEP_MS);
    this.sweepTimer.unref();
  }

  send(deviceId: string, message: DownstreamMessage): boolean {
    if (this.closing) return false;
    const session = this.sessions.get(deviceId);
    if (!session || !session.helloReceived || session.ws.readyState !== WebSocket.OPEN) return false;
    try {
      session.ws.send(JSON.stringify(message));
      return true;
    } catch (error) {
      log('warn', '下行消息写入失败', { deviceId, type: message.type, error: (error as Error).message });
      return false;
    }
  }

  isOnline(deviceId: string): boolean {
    const session = this.sessions.get(deviceId);
    return Boolean(session?.helloReceived && session.ws.readyState === WebSocket.OPEN);
  }

  onlineCount(): number {
    let count = 0;
    for (const session of this.sessions.values()) {
      if (session.helloReceived) count += 1;
    }
    return count;
  }

  closeAll(): void {
    this.closing = true;
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    for (const session of this.sessions.values()) {
      session.ws.close(1001, 'server_shutdown');
    }
    this.wss.close();
  }

  private onUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://localhost');
    } catch {
      writeHttp(socket, 400, 'Bad Request', 'bad url');
      return;
    }
    if (url.pathname !== WS_PATH) {
      writeHttp(socket, 404, 'Not Found', 'not found');
      return;
    }
    const deviceId = url.searchParams.get('deviceId');
    if (!isDeviceId(deviceId)) {
      writeHttp(socket, 400, 'Bad Request', 'deviceId missing or malformed');
      return;
    }

    this.wss.handleUpgrade(req, socket, head, (ws) => {
      void this.onConnection(ws, req, deviceId);
    });
  }

  private async onConnection(
    ws: WebSocket,
    req: IncomingMessage,
    deviceId: string,
  ): Promise<void> {
    if (this.closing) {
      this.reject(ws, 1001, 'server_shutdown');
      return;
    }
    const authorization = req.headers.authorization ?? '';
    const token = authorization.startsWith('Bearer ') ? authorization.slice(7).trim() : '';
    if (!token) {
      this.reject(ws, 4401, 'missing_token');
      return;
    }
    const record = this.store.findActiveToken(sha256Hex(token), 'device');
    if (!record) {
      // 升级后关闭，bridge 才能区分 4401 并尝试 refresh token。
      this.reject(ws, 4401, 'invalid_token');
      return;
    }
    if (record.deviceId !== deviceId) {
      this.reject(ws, 4403, 'device_mismatch');
      return;
    }
    const device = this.store.getDevice(deviceId);
    if (!device) {
      this.reject(ws, 4403, 'device_not_bound');
      return;
    }

    const existing = this.sessions.get(deviceId);
    if (existing && existing !== undefined) {
      existing.replaced = true;
      try {
        existing.ws.close(4001, 'replaced_by_new_connection');
      } catch {
        existing.ws.terminate();
      }
    }

    const connectionId = randomId('conn_', 8);
    const session: BridgeSession = {
      ws,
      deviceId,
      connectionId,
      remoteAddr: req.socket.remoteAddress ?? null,
      connectedAt: nowIso(),
      lastSeen: Date.now(),
      helloReceived: false,
      replaced: false,
      malformed: 0,
      helloTimer: null,
      pingTimer: null,
    };
    this.sessions.set(deviceId, session);
    this.store.saveConnection({
      id: connectionId,
      deviceId,
      connectedAt: session.connectedAt,
      disconnectedAt: null,
      remoteAddr: session.remoteAddr,
      closeCode: null,
      closeReason: null,
    });
    log('info', 'bridge WebSocket 已建立，等待 hello', { deviceId, remote: session.remoteAddr });

    session.helloTimer = setTimeout(() => {
      if (!session.helloReceived) this.reject(ws, 4400, 'hello_timeout');
    }, HELLO_TIMEOUT_MS);
    session.helloTimer.unref();

    ws.on('ping', () => {
      session.lastSeen = Date.now();
      this.devices.heartbeat(deviceId);
      this.devices.setStale(deviceId, false);
    });
    ws.on('pong', () => {
      session.lastSeen = Date.now();
      this.devices.heartbeat(deviceId);
      this.devices.setStale(deviceId, false);
    });

    ws.on('message', (data) => {
      session.lastSeen = Date.now();
      const raw = String(data);
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        session.malformed += 1;
        log('warn', '收到非 JSON 帧', { deviceId, count: session.malformed });
        if (session.malformed >= MAX_MALFORMED) this.reject(ws, 4400, 'malformed_message');
        return;
      }
      if (!isRecord(parsed)) {
        session.malformed += 1;
        return;
      }

      if (!session.helloReceived) {
        const validation = validateHello(parsed, deviceId);
        if (!validation.ok) {
          log('warn', 'hello 校验失败，关闭连接', {
            deviceId,
            code: validation.code,
            reason: validation.reason,
          });
          this.reject(ws, 4400, validation.code ?? 'invalid_hello');
          return;
        }
        try {
          const hello = asHello(parsed);
          const before = this.devices.acceptHello(deviceId, hello);
          session.helloReceived = true;
          if (session.helloTimer) clearTimeout(session.helloTimer);
          this.devices.setOnline(deviceId, true);
          session.pingTimer = setInterval(() => {
            try {
              ws.ping();
            } catch {
              /* sweep 兜底 */
            }
          }, SERVER_PING_MS);
          session.pingTimer.unref();
          log('info', 'bridge hello 通过', {
            deviceId,
            hostname: hello.hostname,
            platform: hello.platform,
            cliVersion: hello.cliVersion,
            protocolVersion: hello.protocolVersion,
            capabilities: hello.capabilities?.length ?? 0,
          });
          if (!before.online) this.tasks.noteReconnect(deviceId);
          try {
            this.maintenance.autoScanOnConnect(deviceId);
          } catch (error) {
            log('warn', '自动扫描触发失败', {
              deviceId,
              error: (error as Error).message,
            });
          }
        } catch (error) {
          log('error', 'hello 处理失败', { deviceId, error: (error as Error).message });
          this.reject(ws, 1011, 'hello_processing_failed');
        }
        return;
      }

      const message = parseUpstream(parsed);
      if (!message) {
        session.malformed += 1;
        return;
      }
      if (message.type === 'ping') {
        // 协议 1.0 的 JSON ping 用于 bridge → 平台，这里只回 pong；WS 协议层 ping 由 ws 自动处理。
        ws.send(JSON.stringify({ type: 'pong', at: Date.now() }));
        return;
      }
      if (message.type === 'plugin_result') {
        this.maintenance.handleResult(deviceId, message as PluginResultMessage);
        return;
      }
      try {
        this.ingest.handle(deviceId, message);
      } catch (error) {
        log('error', '上行消息处理失败（连接保持）', {
          deviceId,
          type: message.type,
          error: (error as Error).message,
        });
      }
    });

    ws.on('close', (code, reasonBuffer) => {
      if (session.helloTimer) clearTimeout(session.helloTimer);
      if (session.pingTimer) clearInterval(session.pingTimer);
      if (this.closing) return;
      const reason = reasonBuffer.toString() || '';
      const current = this.sessions.get(deviceId);
      if (current === session) this.sessions.delete(deviceId);
      this.store.saveConnection({
        id: session.connectionId,
        deviceId,
        connectedAt: session.connectedAt,
        disconnectedAt: nowIso(),
        remoteAddr: session.remoteAddr,
        closeCode: code,
        closeReason: reason,
      });
      if (session.replaced) {
        log('info', '旧连接已被新连接替换', { deviceId, code, reason });
        return;
      }
      if (current === session) {
        this.devices.setOnline(deviceId, false);
        if (session.helloReceived) {
          this.tasks.noteDisconnect(deviceId, `${code} ${reason}`.trim() || 'closed');
          this.maintenance.cancelDevice(
            deviceId,
            `设备连接已断开：${`${code} ${reason}`.trim() || 'closed'}`,
          );
        }
        const device = this.store.getDevice(deviceId);
        if (device) this.hub.publish('device', device);
      }
      log('info', 'bridge WebSocket 断开', { deviceId, code, reason });
    });

    ws.on('error', (error) => {
      log('warn', 'bridge WebSocket 错误', { deviceId, error: error.message });
    });
  }

  private reject(ws: WebSocket, code: number, reason: string): void {
    try {
      ws.close(code, reason.slice(0, 120));
    } catch {
      ws.terminate();
    }
    setTimeout(() => {
      if (ws.readyState !== WebSocket.CLOSED) ws.terminate();
    }, 1_000).unref();
  }

  private sweep(): void {
    const now = Date.now();
    for (const session of this.sessions.values()) {
      if (!session.helloReceived) continue;
      const idle = now - session.lastSeen;
      if (idle > this.config.offlineKillMs) {
        log('warn', '心跳超时，强制断开 bridge', { deviceId: session.deviceId, idleMs: idle });
        session.ws.close(4408, 'heartbeat_timeout');
        setTimeout(() => session.ws.terminate(), 1_000).unref();
        continue;
      }
      if (idle > this.config.offlineAfterMs) {
        this.devices.setStale(session.deviceId, true);
      } else {
        this.devices.setStale(session.deviceId, false);
      }
    }
  }
}

export const BRIDGE_PROTOCOL_VERSION = PROTOCOL_VERSION;
