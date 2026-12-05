import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { CapabilityEntry, Manifest } from './types.js';
import { readJson, sha256Directory, sha256File } from '../util/fs.js';

interface RawManifest {
  [key: string]: unknown;
  schemaVersion?: unknown;
  release?: unknown;
  ref?: unknown;
  commit?: unknown;
  minNode?: unknown;
  capabilities?: unknown;
  pack?: unknown;
  builtAt?: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requiredString(source: Record<string, unknown>, key: string): string {
  const value = source[key];
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`manifest.${key} 必须是非空字符串`);
  }
  return value;
}

function parseCapabilities(value: unknown): CapabilityEntry[] {
  if (!Array.isArray(value)) throw new Error('manifest.capabilities 必须是数组');
  return value.map((entry, index) => {
    if (!isRecord(entry)) throw new Error(`manifest.capabilities[${index}] 必须是对象`);
    const kind = entry['kind'];
    if (kind !== 'cli' && kind !== 'mcp' && kind !== 'skill') {
      throw new Error(`manifest.capabilities[${index}].kind 非法`);
    }
    const capability: CapabilityEntry = {
      id: requiredString(entry, 'id'),
      kind,
      version: requiredString(entry, 'version'),
    };
    if (typeof entry['entry'] === 'string') capability.entry = entry['entry'];
    if (typeof entry['path'] === 'string') capability.path = entry['path'];
    if (typeof entry['sha256'] === 'string') capability.sha256 = entry['sha256'];
    if (Array.isArray(entry['targets'])) {
      capability.targets = entry['targets'].filter(
        (item): item is string => typeof item === 'string',
      );
    }
    if (Array.isArray(entry['tools'])) {
      capability.tools = entry['tools'].filter(
        (item): item is string => typeof item === 'string',
      );
    }
    return capability;
  });
}

/** 兼容 v1 整仓 manifest 与 v2 能力包 manifest。 */
export function normalizeManifest(raw: RawManifest): Manifest {
  const schemaVersion = Number(raw.schemaVersion ?? 1);
  if (schemaVersion === 2) {
    if (!isRecord(raw.pack)) throw new Error('manifest.pack 缺失');
    return {
      schemaVersion: 2,
      release: requiredString(raw.pack, 'version'),
      ref: requiredString(raw.pack, 'ref'),
      commit: requiredString(raw.pack, 'commit'),
      minNode: requiredString(raw.pack, 'minNode'),
      capabilities: parseCapabilities(raw.capabilities),
      packId: requiredString(raw.pack, 'id'),
      ...(typeof raw.pack['builtAt'] === 'string' ? { builtAt: raw.pack['builtAt'] } : {}),
      ...(Array.isArray(raw.packs)
        ? {
            packs: raw.packs.map((entry, index) => {
              if (!isRecord(entry)) throw new Error(`manifest.packs[${index}] 必须是对象`);
              return {
                id: requiredString(entry, 'id'),
                version: requiredString(entry, 'version'),
                ref: requiredString(entry, 'ref'),
                commit: requiredString(entry, 'commit'),
                ...(typeof entry['sha256'] === 'string' ? { sha256: entry['sha256'] } : {}),
              };
            }),
          }
        : {}),
    };
  }
  if (schemaVersion === 1) {
    return {
      schemaVersion: 1,
      release: requiredString(raw, 'release'),
      ref: requiredString(raw, 'ref'),
      commit: requiredString(raw, 'commit'),
      minNode: requiredString(raw, 'minNode'),
      capabilities: parseCapabilities(raw.capabilities),
    };
  }
  throw new Error(`不支持的 manifest schemaVersion=${schemaVersion}`);
}

export function readManifest(repoRoot: string): Promise<Manifest | null> {
  return readJson<RawManifest>(join(repoRoot, 'manifest.json')).then((raw) =>
    raw ? normalizeManifest(raw) : null,
  );
}

export interface VerifyOptions {
  expectedRef?: string;
  expectedCommit?: string;
}

export interface VerifyResult {
  manifest: Manifest;
  warnings: string[];
}

export async function verifyManifest(
  repoRoot: string,
  manifest: Manifest,
  options: VerifyOptions = {},
): Promise<VerifyResult> {
  const warnings: string[] = [];
  if (manifest.schemaVersion !== 1 && manifest.schemaVersion !== 2) {
    throw new Error(`不支持的 manifest schemaVersion=${manifest.schemaVersion}`);
  }
  const requiredMajor = Number.parseInt(manifest.minNode, 10);
  const currentMajor = Number.parseInt(process.versions.node.split('.')[0] ?? '0', 10);
  if (Number.isFinite(requiredMajor) && currentMajor < requiredMajor) {
    throw new Error(`需要 Node >= ${manifest.minNode}，当前 ${process.versions.node}`);
  }
  if (options.expectedCommit && manifest.commit !== 'dev' && manifest.commit !== options.expectedCommit) {
    throw new Error(`manifest.commit 与期望不一致：${manifest.commit} != ${options.expectedCommit}`);
  }
  if (options.expectedRef && manifest.ref !== 'dev') {
    const candidates = new Set([manifest.ref, manifest.commit, manifest.release]);
    if (!candidates.has(options.expectedRef) && !manifest.commit.startsWith(options.expectedRef)) {
      throw new Error(
        `请求的 ref=${options.expectedRef} 与 manifest 的 ref=${manifest.ref} / commit=${manifest.commit} 不一致`,
      );
    }
  }
  for (const capability of manifest.capabilities) {
    const relative = capability.entry ?? capability.path;
    if (!relative) continue;
    const file = join(repoRoot, relative);
    try {
      const info = await stat(file);
      if (capability.kind === 'skill' ? !info.isDirectory() : !info.isFile()) {
        throw new Error(`能力 ${capability.id} 的入口类型不符：${relative}`);
      }
    } catch {
      throw new Error(`能力 ${capability.id} 的入口不存在：${relative}`);
    }
    if (capability.sha256) {
      const actual =
        capability.kind === 'skill'
          ? await sha256Directory(file)
          : await sha256File(file);
      if (actual !== capability.sha256) {
        throw new Error(`能力 ${capability.id} 的 sha256 不匹配`);
      }
    } else {
      warnings.push(`能力 ${capability.id} 未在 manifest 中记录 sha256（dev 发布可忽略）`);
    }
  }
  return { manifest, warnings };
}

export function capabilityById(manifest: Manifest, id: string): CapabilityEntry | undefined {
  return manifest.capabilities.find((capability) => capability.id === id);
}
