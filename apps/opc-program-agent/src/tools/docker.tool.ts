/**
 * Docker build/run operations for CIOperatorAgent.
 */

import { runCommand, type CmdResult } from "./terminal.tool.ts";

export interface DockerRunOptions {
  ports?: string[]; // e.g. ["8080:80"]
  envFile?: string;
  detach?: boolean;
  args?: string[];
}

export function dockerBuild(
  cwd: string,
  tag: string,
  dockerfile = "Dockerfile",
): CmdResult {
  return runCommand(
    `docker build -f ${dockerfile} -t ${tag} .`,
    cwd,
    600_000,
  );
}

export function dockerRun(
  image: string,
  options: DockerRunOptions = {},
): CmdResult {
  const flags: string[] = [];
  for (const p of options.ports ?? []) flags.push(`-p ${p}`);
  if (options.envFile) flags.push(`--env-file ${options.envFile}`);
  if (options.detach) flags.push("-d");
  const args = (options.args ?? []).join(" ");
  return runCommand(`docker run --rm ${flags.join(" ")} ${image} ${args}`.trim());
}

export function dockerStop(containerId: string): CmdResult {
  return runCommand(`docker stop ${containerId}`, undefined, 60_000);
}
