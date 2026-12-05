import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  extractTarball,
  readPackIndex,
  resolvePack,
  selectPackEntry,
} from '../src/core/pack.js';
import { sha256File } from '../src/util/fs.js';

const roots: string[] = [];

function hasTar(): boolean {
  try {
    execFileSync('tar', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

async function makeTarball(): Promise<{ tarball: string; sha256: string; root: string }> {
  const root = await mkdtemp(join(tmpdir(), 'opc-pack-test-'));
  roots.push(root);
  const pack = join(root, 'pack');
  await mkdir(join(pack, 'dist', 'cli'), { recursive: true });
  await writeFile(
    join(pack, 'manifest.json'),
    JSON.stringify({
      schemaVersion: 2,
      pack: { id: 'opc-capabilities', version: '0.2.0', ref: 'v0.2.0', commit: 'a'.repeat(40), minNode: '24' },
      capabilities: [],
    }),
  );
  await writeFile(join(pack, 'dist', 'cli', 'project-scan.js'), '// scan\n');
  const tarball = join(root, 'pack.tar.gz');
  execFileSync('tar', ['-czf', tarball, '-C', root, 'pack']);
  return { tarball, sha256: await sha256File(tarball), root };
}

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

describe.skipIf(!hasTar())('capability pack tarball', () => {
  it('extracts a pack with one top-level directory stripped', async () => {
    const { tarball, root } = await makeTarball();
    const dest = join(root, 'extracted');
    await extractTarball(tarball, dest);
    expect(await readFile(join(dest, 'manifest.json'), 'utf8')).toContain('opc-capabilities');
    expect(await readFile(join(dest, 'dist', 'cli', 'project-scan.js'), 'utf8')).toContain('scan');
  });

  it('resolves a pack from an index and verifies sha256', async () => {
    const { tarball, sha256, root } = await makeTarball();
    const indexFile = join(root, 'index.json');
    await writeFile(
      indexFile,
      JSON.stringify({
        schemaVersion: 1,
        packs: [
          {
            id: 'opc-capabilities',
            ref: 'v0.2.0',
            commit: 'a'.repeat(40),
            tarball: 'pack.tar.gz',
            sha256,
          },
        ],
      }),
    );
    const cacheRoot = join(root, 'cache');
    const resolved = await resolvePack({
      indexFile,
      ref: 'v0.2.0',
      commit: 'a'.repeat(40),
      cacheRoot,
    });
    expect(resolved.source).toBe('index');
    expect(resolved.sha256).toBe(sha256);
    expect(await readFile(join(resolved.dir, 'manifest.json'), 'utf8')).toContain('0.2.0');

    const cached = await resolvePack({
      indexFile,
      ref: 'v0.2.0',
      cacheRoot,
    });
    expect(cached.dir).toBe(resolved.dir);
  });

  it('rejects a sha256 mismatch', async () => {
    const { root } = await makeTarball();
    const indexFile = join(root, 'index.json');
    await writeFile(
      indexFile,
      JSON.stringify({
        packs: [
          {
            ref: 'v0.2.0',
            tarball: 'pack.tar.gz',
            sha256: 'b'.repeat(64),
          },
        ],
      }),
    );
    await expect(
      resolvePack({ indexFile, ref: 'v0.2.0', cacheRoot: join(root, 'cache') }),
    ).rejects.toThrow(/sha256/);
  });
});

describe('pack index', () => {
  it('prefers an exact commit match over ref', () => {
    const index = {
      packs: [
        { ref: 'v1', tarball: 'a.tgz', sha256: 'a'.repeat(64) },
        { ref: 'v1', commit: 'b'.repeat(40), tarball: 'b.tgz', sha256: 'b'.repeat(64) },
      ],
    };
    expect(selectPackEntry(index, 'v1', 'b'.repeat(40))?.tarball).toBe('b.tgz');
    expect(selectPackEntry(index, 'v1')?.tarball).toBe('a.tgz');
    expect(selectPackEntry(index, 'v2')).toBeUndefined();
  });

  it('validates index entries', async () => {
    const root = await mkdtemp(join(tmpdir(), 'opc-index-test-'));
    roots.push(root);
    const file = join(root, 'index.json');
    await writeFile(file, JSON.stringify({ packs: [{ ref: 'v1', tarball: 'a.tgz' }] }));
    await expect(readPackIndex(file)).rejects.toThrow(/sha256/);
  });
});
