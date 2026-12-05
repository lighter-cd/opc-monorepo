/**
 * Shell execution helpers for test / lint runs.
 */

import { execSync, type ExecSyncOptions } from "node:child_process";

export interface CmdResult {
  ok: boolean;
  output: string;
  error?: string;
}

export function runCommand(
  command: string,
  cwd?: string,
  timeoutMs = 120_000,
): CmdResult {
  try {
    const output = String(execSync(command, {
      cwd,
      encoding: "utf-8",
      timeout: timeoutMs,
      stdio: ["ignore", "pipe", "pipe"],
    }));
    return { ok: true, output: output.trim() };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    return {
      ok: false,
      output: (e.stdout ?? "").trim(),
      error: (e.stderr ?? e.message ?? String(err)).trim(),
    };
  }
}

/** Guess-and-run test command based on package.json presence. */
export function runProjectTests(cwd: string): CmdResult {
  return runCommand("npm test --if-present", cwd);
}
