import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readFileSync } from 'node:fs';
import {
  mkdir,
  open,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { homedir } from 'node:os';

export function expandHome(value: string, home = homedir()): string {
  if (value === '~') return home;
  if (value.startsWith('~/') || value.startsWith('~\\')) return join(home, value.slice(2));
  return value;
}

export function opcHome(explicit?: string): string {
  return resolve(expandHome(explicit ?? process.env['OPC_HOME'] ?? '~/.opc'));
}

export async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

export async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

export function toIso(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const ms = value > 1e12 ? value : value > 1e9 ? value * 1000 : value;
    const date = new Date(ms);
    return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
  }
  if (typeof value === 'string') {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
  }
  return undefined;
}

/** 只读文件首行，避免读取会话正文；超过上限则放弃。 */
export async function readFirstLine(path: string, maxBytes = 512 * 1024): Promise<string | null> {
  const handle = await open(path, 'r');
  try {
    const chunks: Buffer[] = [];
    let size = 0;
    while (size < maxBytes) {
      const buffer = Buffer.alloc(Math.min(64 * 1024, maxBytes - size));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
      if (bytesRead === 0) break;
      const slice = buffer.subarray(0, bytesRead);
      const newline = slice.indexOf(0x0a);
      if (newline >= 0) {
        chunks.push(slice.subarray(0, newline));
        size += newline;
        break;
      }
      chunks.push(slice);
      size += bytesRead;
    }
    if (chunks.length === 0) return null;
    return Buffer.concat(chunks).toString('utf8').replace(/\r$/, '');
  } finally {
    await handle.close();
  }
}

export function sha256File(path: string): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(path);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolvePromise(hash.digest('hex')));
  });
}

export function sha256Text(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/**
 * skill 目录哈希：按相对路径排序，对每个文件记录 path\0sha256\n，再整体哈希。
 * 符号链接必须指向目录内部；目录外链接直接拒绝，避免把任意文件带入校验。
 */
export async function sha256Directory(root: string): Promise<string> {
  const base = await realpath(root);
  const entries: Array<{ relative: string; hash: string }> = [];

  const walk = async (dir: string, prefix: string): Promise<void> => {
    const items = await readdir(dir, { withFileTypes: true });
    for (const item of items) {
      const full = join(dir, item.name);
      const relativePath = prefix ? `${prefix}/${item.name}` : item.name;
      let target = full;
      if (item.isSymbolicLink()) {
        target = await realpath(full);
        const rel = relative(base, target);
        if (rel !== '' && (rel.startsWith('..') || isAbsolute(rel))) {
          throw new Error(`skill 目录包含指向目录外的符号链接：${full}`);
        }
        const info = await stat(target);
        if (info.isDirectory()) {
          await walk(target, relativePath);
          continue;
        }
        if (!info.isFile()) continue;
      } else if (item.isDirectory()) {
        await walk(full, relativePath);
        continue;
      } else if (!item.isFile()) {
        continue;
      }
      entries.push({ relative: relativePath, hash: await sha256File(target) });
    }
  };

  await walk(base, '');
  entries.sort((a, b) => (a.relative < b.relative ? -1 : a.relative > b.relative ? 1 : 0));
  return sha256Text(entries.map((entry) => `${entry.relative}\0${entry.hash}\n`).join(''));
}

export async function readJson<T>(path: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as T;
  } catch {
    return null;
  }
}

export async function writeJsonAtomic(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.tmp.${process.pid}`;
  await writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  await rename(tmp, path);
}

export async function backupFile(
  path: string,
  backupDir = dirname(path),
): Promise<string | null> {
  if (!existsSync(path)) return null;
  await mkdir(backupDir, { recursive: true });
  const backup = join(
    backupDir,
    `${basename(path)}.bak.${new Date().toISOString().replace(/[:.]/g, '-')}`,
  );
  await writeFile(backup, await readFile(path));
  return backup;
}

export function isWithinRoots(value: string, roots: string[]): boolean {
  if (roots.length === 0) return true;
  const target = resolve(value);
  return roots.some((root) => {
    const base = resolve(root);
    const rel = relative(base, target);
    return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
  });
}

export function sanitizeRef(value: string): string {
  return value.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 80) || 'dev';
}

export function argValue(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  if (index < 0) return undefined;
  return args[index + 1];
}

export function hasFlag(args: string[], name: string): boolean {
  return args.includes(name);
}

export function fail(message: string): never {
  const error = new Error(message) as Error & { code?: string };
  error.code = 'OPC_CAP_ERROR';
  throw error;
}

export function readPackageVersion(): string {
  try {
    const raw = readFileSync(new URL('../../package.json', import.meta.url), 'utf8');
    const parsed = JSON.parse(raw) as { version?: unknown };
    return typeof parsed.version === 'string' ? parsed.version : '0.0.0';
  } catch {
    return '0.0.0';
  }
}
