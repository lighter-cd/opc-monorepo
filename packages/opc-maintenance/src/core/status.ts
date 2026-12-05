import { join } from 'node:path';
import { readdir } from 'node:fs/promises';
import { readJson } from '../util/fs.js';
import type { InstalledStatus } from './types.js';

export function statusPath(opcHomeDir: string): string {
  return join(opcHomeDir, 'installed.json');
}

export function readStatus(opcHomeDir: string): Promise<InstalledStatus | null> {
  return readJson<InstalledStatus>(statusPath(opcHomeDir));
}

export interface StatusReport {
  ok: boolean;
  problems: string[];
  installed: InstalledStatus | null;
}

export async function inspectStatus(opcHomeDir: string): Promise<StatusReport> {
  const installed = await readStatus(opcHomeDir);
  if (!installed) {
    return { ok: false, problems: ['尚未安装（缺少 installed.json）'], installed: null };
  }
  const problems: string[] = [];
  const { exists, isDirectory } = await import('../util/fs.js');
  if (!(await isDirectory(installed.releaseDir))) {
    problems.push(`release 目录不存在：${installed.releaseDir}`);
  }
  for (const capability of installed.capabilities) {
    if (!(await exists(join(installed.releaseDir, capability)))) {
      problems.push(`能力入口不存在：${capability}`);
    }
  }
  if (installed.targets.cli) {
    const binDir = join(opcHomeDir, 'bin');
    const entries = await readdir(binDir).catch(() => [] as string[]);
    if (entries.length === 0) problems.push(`CLI shim 目录为空或不存在：${binDir}`);
  }
  return { ok: problems.length === 0, problems, installed };
}
