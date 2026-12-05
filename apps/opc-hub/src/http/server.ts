import { createServer, type Server } from 'node:http';
import type { Config } from '../config.js';
import { log, logRequest } from '../logger.js';
import type { Store } from '../store/database.js';
import type { BindingService } from '../services/binding.js';
import type { CapabilityService } from '../services/capabilities.js';
import type { DeviceService } from '../services/devices.js';
import type { Hub } from '../services/hub.js';
import type { MaintenanceService } from '../services/maintenance.js';
import type { ProjectService } from '../services/projects.js';
import type { TaskService } from '../services/tasks.js';
import type { WsGateway } from '../ws/gateway.js';
import { isAdminAuthorized } from './auth.js';
import { sendError, sendJson, sendText } from './respond.js';
import { serveStatic } from './static.js';
import { handleBindingRoute } from './routes/binding.js';
import { handleDashboardRoute } from './routes/dashboard.js';

export interface AppDeps {
  config: Config;
  store: Store;
  binding: BindingService;
  devices: DeviceService;
  tasks: TaskService;
  hub: Hub;
  gateway: WsGateway;
  startedAt: number;
  capabilities: CapabilityService;
  projects: ProjectService;
  maintenance: MaintenanceService;
}

export function createHttpServer(deps: AppDeps): Server {
  return createServer((req, res) => {
    const started = Date.now();
    const method = req.method ?? 'GET';
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    const pathname = url.pathname;

    res.on('finish', () => {
      logRequest(method, pathname, res.statusCode, Date.now() - started);
    });

    void (async () => {
      try {
        if (pathname === '/api/health') {
          await handleDashboardRoute(req, res, url, deps);
          return;
        }

        if (pathname.startsWith('/api/bridge/') || pathname.startsWith('/bridge/')) {
          const handled = await handleBindingRoute(req, res, url, {
            config: deps.config,
            binding: deps.binding,
          });
          if (!handled) sendJson(res, 404, { code: 'not_found', message: 'not found' });
          return;
        }

        if (pathname.startsWith('/api/') || pathname === '/metrics') {
          if (!isAdminAuthorized(req, url, deps.config)) {
            sendJson(res, 401, { code: 'unauthorized', message: '需要管理令牌' });
            return;
          }
          const handled = await handleDashboardRoute(req, res, url, deps);
          if (!handled) sendJson(res, 404, { code: 'not_found', message: 'not found' });
          return;
        }

        if (method === 'GET' || method === 'HEAD') {
          const served = await serveStatic(res, deps.config.publicDir, pathname);
          if (!served) sendText(res, 404, 'not found');
          return;
        }

        sendJson(res, 405, { code: 'method_not_allowed', message: 'method not allowed' });
      } catch (error) {
        if (!res.headersSent) sendError(res, error);
        else log('error', '响应已开始后发生错误', { error: (error as Error).message });
      }
    })();
  });
}
