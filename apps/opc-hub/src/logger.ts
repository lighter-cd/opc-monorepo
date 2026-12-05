export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const LEVEL_ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const threshold: LogLevel = (process.env['LOG_LEVEL'] as LogLevel | undefined) ?? 'info';

function timestamp(): string {
  return new Date().toISOString();
}

export function log(level: LogLevel, message: string, meta?: Record<string, unknown>): void {
  if (LEVEL_ORDER[level] < LEVEL_ORDER[threshold]) return;
  const suffix = meta && Object.keys(meta).length > 0 ? ` ${JSON.stringify(meta)}` : '';
  const line = `${timestamp()} ${level.toUpperCase().padEnd(5)} ${message}${suffix}`;
  if (level === 'error') process.stderr.write(`${line}\n`);
  else process.stdout.write(`${line}\n`);
}

/** 请求日志：刻意丢弃 query（可能含 ?token=）与 Authorization。 */
export function logRequest(method: string, pathname: string, status: number, ms: number): void {
  log(status >= 500 ? 'error' : 'info', `${method} ${pathname} ${status} ${ms}ms`);
}
