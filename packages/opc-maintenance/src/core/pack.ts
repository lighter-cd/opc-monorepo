import { gunzipSync } from 'node:zlib';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { sha256File } from '../util/fs.js';

const MAX_ARCHIVE_BYTES = 256 * 1024 * 1024;
const MAX_ENTRIES = 20_000;

export interface PackIndexEntry {
  id?: string;
  ref: string;
  commit?: string;
  tarball: string;
  sha256: string;
}

export interface PackIndex {
  schemaVersion?: number;
  packs: PackIndexEntry[];
}

export interface ExtractOptions {
  stripComponents?: number;
  /** 能力包必须包含 manifest.json；维护工具发布包不要求。 */
  requireManifest?: boolean;
}

function readString(buffer: Buffer, offset: number, length: number): string {
  const slice = buffer.subarray(offset, offset + length);
  const end = slice.indexOf(0);
  return (end >= 0 ? slice.subarray(0, end) : slice).toString('utf8');
}

function readOctal(buffer: Buffer, offset: number, length: number): number {
  const value = readString(buffer, offset, length).trim();
  return value ? Number.parseInt(value, 8) : 0;
}

function safeTarget(dest: string, relativePath: string): string {
  if (relativePath.includes('\0')) throw new Error('能力包包含 NUL 路径');
  const target = resolve(dest, relativePath);
  const rel = relative(dest, target);
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error(`能力包路径逃逸：${relativePath}`);
  }
  return target;
}

/** 解压 gzip tar 能力包；拒绝符号链接、硬链接和目录逃逸。 */
export async function extractTarball(
  tarball: string,
  dest: string,
  options: ExtractOptions = {},
): Promise<void> {
  const compressed = await readFile(tarball);
  if (compressed.length > MAX_ARCHIVE_BYTES) throw new Error('能力包 tarball 过大');
  let data: Buffer;
  try {
    data = gunzipSync(compressed, { maxOutputLength: MAX_ARCHIVE_BYTES });
  } catch {
    throw new Error('能力包不是有效的 gzip tarball');
  }
  const strip = Math.max(0, options.stripComponents ?? 1);
  await rm(dest, { recursive: true, force: true });
  await mkdir(dest, { recursive: true });

  let offset = 0;
  let entries = 0;
  while (offset + 512 <= data.length) {
    const header = data.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;
    entries += 1;
    if (entries > MAX_ENTRIES) throw new Error('能力包条目过多');

    const name = readString(header, 0, 100);
    const prefix = readString(header, 345, 155);
    const fullName = prefix ? `${prefix}/${name}` : name;
    const size = readOctal(header, 124, 12);
    const type = String.fromCharCode(header[156] ?? 0x30);
    const mode = readOctal(header, 100, 8) || 0o644;
    offset += 512;
    const content = data.subarray(offset, offset + size);
    offset += Math.ceil(size / 512) * 512;

    const parts = fullName.split('/').filter(Boolean);
    if (parts.length <= strip) continue;
    const relativePath = parts.slice(strip).join('/');
    if (!relativePath) continue;

    if (type === '2' || type === '1') {
      throw new Error(`能力包不允许链接条目：${fullName}`);
    }
    const target = safeTarget(dest, relativePath);
    if (type === '5') {
      await mkdir(target, { recursive: true, mode: 0o755 });
      continue;
    }
    if (type !== '0' && type !== '\0' && type !== '7') continue;
    await mkdir(dirname(target), { recursive: true, mode: 0o755 });
    await writeFile(target, content, { mode });
  }

  if (options.requireManifest !== false && !existsSync(join(dest, 'manifest.json'))) {
    throw new Error('能力包缺少 manifest.json');
  }
}

export async function readPackIndex(file: string): Promise<PackIndex> {
  const raw = JSON.parse(await readFile(file, 'utf8')) as unknown;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('pack_index 必须是 JSON 对象');
  }
  const packs = (raw as Record<string, unknown>)['packs'];
  if (!Array.isArray(packs)) throw new Error('pack_index.packs 必须是数组');
  const entries: PackIndexEntry[] = packs.map((entry, index) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new Error(`pack_index.packs[${index}] 必须是对象`);
    }
    const record = entry as Record<string, unknown>;
    const ref = record['ref'];
    const tarball = record['tarball'];
    const sha256 = record['sha256'];
    if (typeof ref !== 'string' || ref.length === 0) {
      throw new Error(`pack_index.packs[${index}].ref 缺失`);
    }
    if (typeof tarball !== 'string' || tarball.length === 0) {
      throw new Error(`pack_index.packs[${index}].tarball 缺失`);
    }
    if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) {
      throw new Error(`pack_index.packs[${index}].sha256 必须是 64 位小写十六进制`);
    }
    return {
      ...(typeof record['id'] === 'string' ? { id: record['id'] } : {}),
      ref,
      ...(typeof record['commit'] === 'string' ? { commit: record['commit'] } : {}),
      tarball,
      sha256,
    };
  });
  return { ...(typeof (raw as Record<string, unknown>)['schemaVersion'] === 'number'
    ? { schemaVersion: (raw as Record<string, unknown>)['schemaVersion'] as number }
    : {}), packs: entries };
}

/** commit 精确匹配优先，其次 ref。 */
export function selectPackEntry(
  index: PackIndex,
  ref: string,
  commit?: string,
): PackIndexEntry | undefined {
  if (commit) {
    const byCommit = index.packs.find((entry) => entry.commit === commit);
    if (byCommit) return byCommit;
  }
  return index.packs.find((entry) => entry.ref === ref);
}

export interface ResolvePackOptions {
  pack?: string;
  indexFile?: string;
  ref?: string;
  commit?: string;
  cacheRoot: string;
}

export interface ResolvedPack {
  dir: string;
  source: 'directory' | 'tarball' | 'index' | 'current';
  sha256?: string;
}

async function materializeTarball(
  tarball: string,
  cacheRoot: string,
  expectedSha256?: string,
  source: 'tarball' | 'index' = 'tarball',
): Promise<ResolvedPack> {
  const sha256 = await sha256File(tarball);
  if (expectedSha256 && sha256 !== expectedSha256) {
    throw new Error(`能力包 sha256 不匹配：${sha256} != ${expectedSha256}`);
  }
  const dir = join(cacheRoot, sha256.slice(0, 16));
  const marker = join(dir, '.pack-ready');
  if (existsSync(marker) && existsSync(join(dir, 'manifest.json'))) {
    return { dir, source, sha256 };
  }
  const temp = `${dir}.tmp.${process.pid}`;
  await rm(temp, { recursive: true, force: true });
  await mkdir(dirname(dir), { recursive: true });
  try {
    await extractTarball(tarball, temp);
    await writeFile(join(temp, '.pack-ready'), `${sha256}\n`, 'utf8');
    await rm(dir, { recursive: true, force: true });
    await rename(temp, dir);
  } catch (error) {
    await rm(temp, { recursive: true, force: true });
    throw error;
  }
  return { dir, source, sha256 };
}

/** 解析并准备能力包：目录直接使用；tarball 解压到缓存；索引按 ref/commit 查找。 */
export async function resolvePack(options: ResolvePackOptions): Promise<ResolvedPack> {
  if (options.pack) {
    const target = resolve(options.pack);
    const info = await stat(target).catch(() => null);
    if (!info) throw new Error(`能力包不存在：${target}`);
    if (info.isDirectory()) {
      if (!existsSync(join(target, 'manifest.json'))) {
        throw new Error(`能力包目录缺少 manifest.json：${target}`);
      }
      return { dir: target, source: 'directory' };
    }
    if (info.isFile()) {
      return materializeTarball(target, options.cacheRoot);
    }
    throw new Error(`能力包路径类型不支持：${target}`);
  }

  if (options.indexFile && options.ref) {
    const indexFile = resolve(options.indexFile);
    const index = await readPackIndex(indexFile);
    const entry = selectPackEntry(index, options.ref, options.commit);
    if (!entry) {
      throw new Error(
        `pack_index 中没有匹配的能力包：ref=${options.ref}${options.commit ? ` commit=${options.commit}` : ''}`,
      );
    }
    const tarball = resolve(dirname(indexFile), entry.tarball);
    return materializeTarball(tarball, options.cacheRoot, entry.sha256, 'index');
  }

  throw new Error('未找到能力包：需要 --pack 或 --pack-index');
}
