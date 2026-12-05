/**
 * Prefixed leveled logger. Writes to stderr so stdout stays clean
 * for pipeline output.
 */

export type LogLevel = "debug" | "info" | "warn" | "error";

export interface Logger {
  debug(msg: string, data?: Record<string, unknown>): void;
  info(msg: string, data?: Record<string, unknown>): void;
  warn(msg: string, data?: Record<string, unknown>): void;
  error(msg: string, data?: Record<string, unknown>): void;
  /** Return a new logger with an extra tag prepended (e.g. agent name). */
  child(tag: string): Logger;
}

const LEVEL_ORDER: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

export function createLogger(opts?: {
  level?: LogLevel;
  tags?: string[];
}): Logger {
  const minLevel = LEVEL_ORDER[opts?.level ?? "info"];
  const tags = opts?.tags ?? [];

  const write = (level: LogLevel, msg: string, data?: Record<string, unknown>) => {
    if (LEVEL_ORDER[level] < minLevel) return;
    const ts = new Date().toISOString();
    const tagStr = tags.length ? ` [${tags.join(":")}]` : "";
    const dataStr = data && Object.keys(data).length
      ? ` ${JSON.stringify(data)}`
      : "";
    process.stderr.write(`[${ts}] [${level.toUpperCase()}]${tagStr} ${msg}${dataStr}\n`);
  };

  return {
    debug: (msg, data) => write("debug", msg, data),
    info: (msg, data) => write("info", msg, data),
    warn: (msg, data) => write("warn", msg, data),
    error: (msg, data) => write("error", msg, data),
    child: (tag) => createLogger({ level: opts?.level, tags: [...tags, tag] }),
  };
}
