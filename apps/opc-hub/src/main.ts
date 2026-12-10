import { loadConfig } from './config.js';
import { log } from './logger.js';
import { BindingService } from './services/binding.js';
import { CapabilityService } from './services/capabilities.js';
import { DeviceService } from './services/devices.js';
import { Hub } from './services/hub.js';
import { IngestService } from './services/ingest.js';
import { MaintenanceService } from './services/maintenance.js';
import { ProjectService } from './services/projects.js';
import { TaskService } from './services/tasks.js';
import { Store } from './store/database.js';
import { WsGateway } from './ws/gateway.js';
import { createHttpServer } from './http/server.js';

const config = loadConfig();
const startedAt = Date.now();

const store = new Store(config.dbPath);
const hub = new Hub();
const devices = new DeviceService(store, hub, config);
const tasks = new TaskService(store, devices, hub, config);
const capabilities = new CapabilityService(store);
const projects = new ProjectService(store, devices);
const maintenance = new MaintenanceService(store, devices, projects, hub, config.autoScanOnConnect);
const ingest = new IngestService(store, devices, tasks, hub);
const binding = new BindingService(store, config);
const gateway = new WsGateway(config, store, devices, tasks, ingest, maintenance, hub);

const server = createHttpServer({
  config,
  store,
  binding,
  devices,
  tasks,
  hub,
  gateway,
  startedAt,
  capabilities,
  projects,
  maintenance,
});
gateway.attach(server);

const watchdog = setInterval(() => {
  const marked = tasks.watchdog();
  if (marked > 0) log('warn', `看门狗标记 ${marked} 个失联任务`);
}, 15_000);
watchdog.unref();

const retention = setInterval(() => {
  store.pruneOldData();
}, 60 * 60_000);
retention.unref();

server.on('error', (error) => {
  log('error', 'HTTP 服务错误', { error: error.message });
  process.exitCode = 1;
  process.exit(1);
});

server.listen(config.port, config.host, () => {
  log('info', `OPC Hub 已启动：${config.publicUrl}`);
  log('info', `看板：${config.publicUrl}/  数据库：${config.dbPath}`);
  log('info', `bridge 接入命令：agent-bridge connect ${config.publicUrl}`);
  if (config.host !== '127.0.0.1' && config.host !== '::1' && !config.adminToken) {
    log('warn', '当前监听非回环地址且未设置 ADMIN_TOKEN；请勿把看板直接暴露到公网');
  }
});

let shuttingDown = false;
function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  log('info', `收到 ${signal}，正在关闭…`);
  clearInterval(watchdog);
  clearInterval(retention);
  gateway.closeAll();
  server.close(() => {
    store.close();
    process.exit(0);
  });
  setTimeout(() => {
    store.close();
    process.exit(0);
  }, 3_000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
