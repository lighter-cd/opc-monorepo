import { stat } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { homedir } from 'node:os';
import {
  claudeCodeAdapter,
  codeBuddyAdapter,
  codexAdapter,
  deepseekHarnessAdapter,
  opencodeAdapter,
} from '../../adapters/sessions/index.js';
import { isWithinRoots } from '../../util/fs.js';
import type {
  ScanOptions,
  ScanReport,
  ScannedAgent,
  ScannedProject,
  ScanSourceReport,
  SessionAdapter,
} from './types.js';

const ADAPTERS: SessionAdapter[] = [
  claudeCodeAdapter,
  codexAdapter,
  opencodeAdapter,
  deepseekHarnessAdapter,
  codeBuddyAdapter,
];

function normalizePath(value: string, home: string): string | null {
  if (!value || value.includes('\0')) return null;
  const expanded =
    value.startsWith('~/') || value.startsWith('~\\')
      ? resolve(home, value.slice(2))
      : value;
  if (!expanded.startsWith('/') && !/^[A-Za-z]:[\\/]/.test(expanded)) return null;
  return resolve(expanded);
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} 超时（${timeoutMs}ms）`)), timeoutMs);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function scanProjects(options: ScanOptions = {}): Promise<ScanReport> {
  const home = resolve(options.home ?? homedir());
  const roots = (options.roots ?? []).map((root) => resolve(root));
  const maxProjects = Math.max(1, Math.min(options.maxProjects ?? 500, 5_000));
  const timeoutMs = Math.max(500, Math.min(options.timeoutMs ?? 15_000, 120_000));
  const limits = { maxFiles: 1_000, maxLineBytes: 512 * 1024 };

  const sources: ScanSourceReport[] = [];
  const warnings: string[] = [];
  const merged = new Map<string, ScannedProject>();

  for (const adapter of ADAPTERS) {
    let detected = false;
    try {
      detected = await adapter.detect(home);
      if (!detected) {
        sources.push({ kind: adapter.kind, detected: false, found: 0 });
        continue;
      }
      const discovered = await withTimeout(adapter.scan(home, limits), timeoutMs, adapter.kind);
      sources.push({ kind: adapter.kind, detected: true, found: discovered.length });
      for (const item of discovered) {
        const path = normalizePath(item.path, home);
        if (!path) continue;
        if (!isWithinRoots(path, roots)) continue;
        const key = process.platform === 'win32' ? path.toLowerCase() : path;
        const existing = merged.get(key);
        const agent: ScannedAgent = {
          kind: adapter.kind,
          ...(item.lastUsedAt ? { lastUsedAt: item.lastUsedAt } : {}),
        };
        if (existing) {
          if (!existing.agents.some((entry) => entry.kind === agent.kind)) {
            existing.agents.push(agent);
          }
          existing.evidence = [...new Set([...existing.evidence, ...item.evidence])];
          if (item.lastUsedAt && (!existing.lastUsedAt || item.lastUsedAt > existing.lastUsedAt)) {
            existing.lastUsedAt = item.lastUsedAt;
          }
        } else {
          merged.set(key, {
            path,
            name: basename(path),
            exists: false,
            confidence: 'low',
            agents: [agent],
            evidence: [...item.evidence],
            ...(item.lastUsedAt ? { lastUsedAt: item.lastUsedAt } : {}),
          });
        }
      }
    } catch (error) {
      const message = (error as Error).message;
      sources.push({ kind: adapter.kind, detected, found: 0, error: message });
      warnings.push(`${adapter.kind}: ${message}`);
    }
  }

  const projects = [...merged.values()];
  for (const project of projects) {
    try {
      project.exists = (await stat(project.path)).isDirectory();
    } catch {
      project.exists = false;
    }
    project.confidence = project.exists
      ? project.agents.length > 1
        ? 'high'
        : 'medium'
      : 'low';
  }

  projects.sort((a, b) => {
    if (a.exists !== b.exists) return a.exists ? -1 : 1;
    if (a.lastUsedAt && b.lastUsedAt && a.lastUsedAt !== b.lastUsedAt) {
      return a.lastUsedAt < b.lastUsedAt ? 1 : -1;
    }
    if (a.lastUsedAt && !b.lastUsedAt) return -1;
    if (!a.lastUsedAt && b.lastUsedAt) return 1;
    return a.path.localeCompare(b.path);
  });

  const truncated = projects.length > maxProjects;
  return {
    kind: 'scan',
    version: 1,
    generatedAt: new Date().toISOString(),
    home,
    roots,
    projects: projects.slice(0, maxProjects),
    sources,
    warnings,
    truncated,
  };
}

export type {
  ScanOptions,
  ScanReport,
  ScannedAgent,
  ScannedProject,
  ScanSourceReport,
} from './types.js';
