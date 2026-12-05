import { basename } from 'node:path';
import { cp, mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { CapabilityEntry, Manifest, PackRef } from './types.js';
import { readManifest, verifyManifest } from './manifest.js';

const SKIP_COPY = new Set([
  '.git',
  '.opc',
  '.opencode',
  'node_modules',
  'test',
  'coverage',
  'data',
  'artifacts',
]);

interface PackInput {
  dir: string;
  manifest: Manifest;
}

function prefixed(capability: CapabilityEntry, packId: string): CapabilityEntry {
  return {
    ...capability,
    ...(capability.entry ? { entry: `packs/${packId}/${capability.entry}` } : {}),
    ...(capability.path ? { path: `packs/${packId}/${capability.path}` } : {}),
  };
}

/**
 * 把多个能力包组合到同一个 release：
 * - 每个包原样放在 packs/<id>/；
 * - 顶层 manifest 合并能力条目，路径加 packs/<id>/ 前缀；
 * - capability id 冲突直接拒绝。
 */
export async function composePacks(options: {
  packDirs: string[];
  releaseDir: string;
  ref: string;
  commit: string;
}): Promise<Manifest> {
  if (options.packDirs.length < 2) {
    throw new Error('组合安装至少需要两个能力包');
  }
  const packs: PackInput[] = [];
  const seenPackIds = new Set<string>();
  for (const dir of options.packDirs) {
    const resolved = resolve(dir);
    const manifest = await readManifest(resolved);
    if (!manifest) throw new Error(`能力包缺少 manifest.json：${resolved}`);
    if (manifest.schemaVersion !== 2 || !manifest.packId) {
      throw new Error(`组合安装要求 manifest v2 且包含 pack.id：${resolved}`);
    }
    if (seenPackIds.has(manifest.packId)) {
      throw new Error(`能力包 id 重复：${manifest.packId}`);
    }
    seenPackIds.add(manifest.packId);
    await verifyManifest(resolved, manifest);
    packs.push({ dir: resolved, manifest });
  }

  const capabilityIds = new Set<string>();
  const merged: CapabilityEntry[] = [];
  for (const pack of packs) {
    const packId = pack.manifest.packId as string;
    for (const capability of pack.manifest.capabilities) {
      if (capabilityIds.has(capability.id)) {
        throw new Error(`组合安装中 capability id 冲突：${capability.id}`);
      }
      capabilityIds.add(capability.id);
      merged.push(prefixed(capability, packId));
    }
  }

  await mkdir(options.releaseDir, { recursive: true });
  for (const pack of packs) {
    const target = join(options.releaseDir, 'packs', pack.manifest.packId as string);
    await cp(pack.dir, target, {
      recursive: true,
      filter: (source) => !SKIP_COPY.has(basename(source)),
    });
  }

  const minNode = String(
    Math.max(...packs.map((pack) => Number.parseInt(pack.manifest.minNode, 10) || 0)),
  );
  const refs: PackRef[] = packs.map((pack) => ({
    id: pack.manifest.packId as string,
    version: pack.manifest.release,
    ref: pack.manifest.ref,
    commit: pack.manifest.commit,
  }));
  const manifest: Manifest = {
    schemaVersion: 2,
    release: refs.map((pack) => pack.version).join('+'),
    ref: options.ref,
    commit: options.commit,
    minNode,
    packId: 'opc-composition',
    packs: refs,
    capabilities: merged,
  };
  const raw = {
    schemaVersion: 2,
    pack: {
      id: manifest.packId,
      version: manifest.release,
      ref: manifest.ref,
      commit: manifest.commit,
      minNode: manifest.minNode,
    },
    ...(manifest.packs ? { packs: manifest.packs } : {}),
    capabilities: manifest.capabilities,
  };
  await writeFile(
    join(options.releaseDir, 'manifest.json'),
    `${JSON.stringify(raw, null, 2)}\n`,
    'utf8',
  );
  await verifyManifest(options.releaseDir, manifest, {
    ...(options.commit !== 'dev' ? { expectedCommit: options.commit } : {}),
  });
  return manifest;
}
