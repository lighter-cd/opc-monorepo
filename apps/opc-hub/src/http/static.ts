import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import type { ServerResponse } from 'node:http';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
};

const APP_CSP =
  "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";

export async function serveStatic(
  res: ServerResponse,
  publicDir: string,
  pathname: string,
): Promise<boolean> {
  const relative = pathname === '/' ? '/index.html' : pathname;
  const filePath = resolve(publicDir, `.${relative}`);
  if (!filePath.startsWith(`${resolve(publicDir)}${sep}`) && filePath !== resolve(publicDir)) {
    return false;
  }
  try {
    const data = await readFile(filePath);
    const type = MIME[extname(filePath).toLowerCase()] ?? 'application/octet-stream';
    res.writeHead(200, {
      'content-type': type,
      'content-length': data.length,
      // 编译产物文件名不带内容哈希，禁用强缓存，避免重新构建后浏览器仍跑旧 JS。
      'cache-control': 'no-cache',
      'content-security-policy': APP_CSP,
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
    });
    res.end(data);
    return true;
  } catch {
    return false;
  }
}
