import type { IncomingMessage } from 'node:http';
import type { Config } from '../config.js';
import { safeEqual } from '../util/ids.js';

function parseCookies(header: string | undefined): Map<string, string> {
  const cookies = new Map<string, string>();
  if (!header) return cookies;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    try {
      cookies.set(key, decodeURIComponent(part.slice(eq + 1).trim()));
    } catch {
      cookies.set(key, part.slice(eq + 1).trim());
    }
  }
  return cookies;
}

/** 管理面鉴权：Bearer / x-admin-token / Cookie / SSE 的 ?token=。未配置时全部放行。 */
export function isAdminAuthorized(req: IncomingMessage, url: URL, config: Config): boolean {
  if (!config.adminToken) return true;
  const expected = config.adminToken;
  const authorization = req.headers.authorization ?? '';
  if (authorization.startsWith('Bearer ') && safeEqual(authorization.slice(7).trim(), expected)) {
    return true;
  }
  const headerToken = req.headers['x-admin-token'];
  if (typeof headerToken === 'string' && safeEqual(headerToken, expected)) return true;
  const queryToken = url.searchParams.get('token');
  if (queryToken && safeEqual(queryToken, expected)) return true;
  const cookie = parseCookies(req.headers.cookie).get('opc_admin');
  if (cookie && safeEqual(cookie, expected)) return true;
  return false;
}
