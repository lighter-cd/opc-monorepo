import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { CapabilityEntry, CapabilityProfile, Manifest } from './types.js';
import { readJson, sha256Directory, sha256File } from '../util/fs.js';

interface RawManifest {
  [key: string]: unknown;
  schemaVersion?: unknown;
  release?: unknown;
  ref?: unknown;
  commit?: unknown;
  minNode?: unknown;
  capabilities?: unknown;
  profiles?: unknown;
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
    if (isRecord(entry['locales'])) {
      capability.locales = {};
      for (const [locale, variant] of Object.entries(entry['locales'])) {
        if (!isRecord(variant) || typeof variant['path'] !== 'string') continue;
        capability.locales[locale] = {
          path: variant['path'],
          ...(typeof variant['sha256'] === 'string' ? { sha256: variant['sha256'] } : {}),
        };
      }
    }
    return capability;
  });
}

function parseProfiles(value: unknown): Record<string, CapabilityProfile> | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value)) throw new Error('manifest.profiles 必须是对象');
  const profiles: Record<string, CapabilityProfile> = {};
  for (const [id, raw] of Object.entries(value)) {
    if (!isRecord(raw)) throw new Error(`manifest.profiles.${id} 必须是对象`);
    const capabilities = Array.isArray(raw['capabilities'])
      ? raw['capabilities'].filter((item): item is string => typeof item === 'string')
      : [];
    if (capabilities.length === 0) throw new Error(`manifest.profiles.${id}.capabilities 不能为空`);
    const profile: CapabilityProfile = { capabilities };
    if (typeof raw['title'] === 'string') profile.title = raw['title'];
    if (typeof raw['description'] === 'string') profile.description = raw['description'];
    if (Array.isArray(raw['optionalCapabilities'])) {
      profile.optionalCapabilities = raw['optionalCapabilities'].filter(
        (item): item is string => typeof item === 'string',
      );
    }
    if (isRecord(raw['frameworkCapabilities'])) {
      profile.frameworkCapabilities = {};
      for (const [framework, list] of Object.entries(raw['frameworkCapabilities'])) {
        if (!Array.isArray(list)) continue;
        profile.frameworkCapabilities[framework] = list.filter(
          (item): item is string => typeof item === 'string',
        );
      }
    }
    profiles[id] = profile;
  }
  return profiles;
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
      ...(raw.profiles !== undefined ? { profiles: parseProfiles(raw.profiles) } : {}),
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
      ...(raw.profiles !== undefined ? { profiles: parseProfiles(raw.profiles) } : {}),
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
    for (const [locale, variant] of Object.entries(capability.locales ?? {})) {
      const localePath = join(repoRoot, variant.path);
      try {
        const info = await stat(localePath);
        if (capability.kind === 'skill' ? !info.isDirectory() : !info.isFile()) {
          throw new Error('类型不符');
        }
      } catch {
        throw new Error(`能力 ${capability.id} 的 ${locale} 入口不存在：${variant.path}`);
      }
      if (variant.sha256) {
        const actual =
          capability.kind === 'skill'
            ? await sha256Directory(localePath)
            : await sha256File(localePath);
        if (actual !== variant.sha256) {
          throw new Error(`能力 ${capability.id} 的 ${locale} sha256 不匹配`);
        }
      }
    }
  }
  for (const [profileId, profile] of Object.entries(manifest.profiles ?? {})) {
    const ids = [
      ...profile.capabilities,
      ...Object.values(profile.frameworkCapabilities ?? {}).flat(),
      ...(profile.optionalCapabilities ?? []),
    ];
    for (const id of ids) {
      if (!manifest.capabilities.some((capability) => capability.id === id)) {
        throw new Error(`profile ${profileId} 引用了不存在的能力：${id}`);
      }
    }
  }
  return { manifest, warnings };
}

export function capabilityById(manifest: Manifest, id: string): CapabilityEntry | undefined {
  return manifest.capabilities.find((capability) => capability.id === id);
}

/** profile 选中的能力；未知 profile 抛错。 */
export function capabilitiesForProfile(manifest: Manifest, profileId: string): CapabilityEntry[] {
  const profile = manifest.profiles?.[profileId];
  if (!profile) throw new Error(`未知能力 profile：${profileId}`);
  const wanted = new Set(profile.capabilities);
  return manifest.capabilities.filter((capability) => wanted.has(capability.id));
}

/** 选择本地化 skill 路径；缺省使用 capability.path。 */
export function capabilityPathForLocale(
  capability: CapabilityEntry,
  locale: string | undefined,
): string | undefined {
  if (!locale) return capability.path;
  return capability.locales?.[locale]?.path ?? capability.path;
}
