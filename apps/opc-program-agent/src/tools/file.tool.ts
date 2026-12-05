/**
 * JSON-safe file helpers shared by pipeline agents.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** Read + parse a JSON file; returns null when missing or malformed. */
export function safeReadJSON<T>(file: string): T | null {
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, "utf-8")) as T;
  } catch {
    return null;
  }
}

/** Write a JSON file, creating parent directories. */
export function safeWriteJSON(file: string, data: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(data, null, 2));
}
