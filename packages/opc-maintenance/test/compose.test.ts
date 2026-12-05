import { cp, lstat, mkdir, mkdtemp, readFile, readlink, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { installCapabilities, rollbackCapabilities } from '../src/core/install.js';
import { inspectStatus } from '../src/core/status.js';

const roots: string[] = [];

async function makeRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'opc-compose-test-'));
  roots.push(root);
  return root;
}

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

interface PackSpec {
  id: string;
  capability: string;
  withMcp?: boolean;
  withSkill?: boolean;
}

async function makePack(root: string, spec: PackSpec): Promise<string> {
  const pack = join(root, spec.id);
  await mkdir(join(pack, 'dist', 'cli'), { recursive: true });
  await writeFile(join(pack, 'dist', 'cli', `${spec.capability}.js`), '// cli\n');
  const capabilities: unknown[] = [
    {
      id: spec.capability,
      kind: 'cli',
      version: '0.1.0',
      entry: `dist/cli/${spec.capability}.js`,
      targets: ['cli'],
    },
  ];
  if (spec.withMcp) {
    await mkdir(join(pack, 'dist', 'mcp'), { recursive: true });
    await writeFile(join(pack, 'dist', 'mcp', 'server.js'), '// mcp\n');
    capabilities.push({
      id: `${spec.id}-mcp`,
      kind: 'mcp',
      version: '0.1.0',
      entry: 'dist/mcp/server.js',
      targets: ['opencode'],
    });
  }
  if (spec.withSkill) {
    await mkdir(join(pack, 'skills', spec.capability), { recursive: true });
    await writeFile(join(pack, 'skills', spec.capability, 'SKILL.md'), `# ${spec.capability}\n`);
    capabilities.push({
      id: `${spec.capability}-skill`,
      kind: 'skill',
      version: '0.1.0',
      path: `skills/${spec.capability}`,
      targets: ['opencode'],
    });
  }
  await writeFile(
    join(pack, 'manifest.json'),
    JSON.stringify({
      schemaVersion: 2,
      pack: { id: spec.id, version: '0.1.0', ref: 'dev', commit: 'dev', minNode: '24' },
      capabilities,
    }),
  );
  return pack;
}

describe('multi-pack composition', () => {
  it('installs multiple packs under packs/<id> and merges capabilities', async () => {
    const root = await makeRoot();
    const packA = await makePack(root, {
      id: 'pack-a',
      capability: 'scan-a',
      withMcp: true,
      withSkill: true,
    });
    const packB = await makePack(root, {
      id: 'pack-b',
      capability: 'scan-b',
      withSkill: true,
    });
    const home = join(root, 'home');
    await mkdir(join(home, '.config', 'opencode'), { recursive: true });
    const opcHome = join(home, '.opc');

    const result = await installCapabilities({
      repoRoot: packA,
      packs: [packB],
      opcHomeDir: opcHome,
      userHome: home,
      ref: 'dev',
      scope: 'global',
      targets: 'cli,opencode',
      nodePath: process.execPath,
    });

    expect(result.status.pack?.id).toBe('opc-composition');
    expect(result.status.packs?.map((pack) => pack.id).sort()).toEqual(['pack-a', 'pack-b']);
    expect(result.status.capabilities.sort()).toEqual([
      'packs/pack-a/dist/cli/scan-a.js',
      'packs/pack-a/dist/mcp/server.js',
      'packs/pack-a/skills/scan-a',
      'packs/pack-b/dist/cli/scan-b.js',
      'packs/pack-b/skills/scan-b',
    ].sort());
    const shimA = await lstat(join(opcHome, 'bin', 'scan-a'));
    const shimB = await lstat(join(opcHome, 'bin', 'scan-b'));
    expect(shimA.isSymbolicLink() || shimA.isFile()).toBe(true);
    expect(shimB.isSymbolicLink() || shimB.isFile()).toBe(true);

    const opencode = JSON.parse(
      await readFile(join(home, '.config', 'opencode', 'opencode.json'), 'utf8'),
    ) as { mcp: { servers: Record<string, { command: string[] }> } };
    expect(opencode.mcp.servers['pack-a-mcp']?.command[1]).toContain(
      join('packs', 'pack-a', 'dist', 'mcp', 'server.js'),
    );
    expect(
      await readFile(join(home, '.config', 'opencode', 'skills', 'scan-a-skill', 'SKILL.md'), 'utf8'),
    ).toContain('scan-a');
    expect(
      await readFile(join(home, '.config', 'opencode', 'skills', 'scan-b-skill', 'SKILL.md'), 'utf8'),
    ).toContain('scan-b');

    const status = await inspectStatus(opcHome);
    expect(status.ok).toBe(true);
    expect(await readFile(join(result.status.releaseDir, 'manifest.json'), 'utf8')).toContain(
      'opc-composition',
    );

    const previous = join(opcHome, 'releases', 'prev');
    await cp(result.status.releaseDir, previous, { recursive: true });
    const rolled = await rollbackCapabilities({
      opcHomeDir: opcHome,
      userHome: home,
      to: 'prev',
      nodePath: process.execPath,
    });
    expect(rolled.status.releaseDir).toBe(previous);
    expect(await readlink(join(opcHome, 'current'))).toBe(previous);
  });

  it('rejects duplicate capability ids across packs', async () => {
    const root = await makeRoot();
    const packA = await makePack(root, { id: 'pack-a', capability: 'same' });
    const packB = await makePack(root, { id: 'pack-b', capability: 'same' });
    await expect(
      installCapabilities({
        repoRoot: packA,
        packs: [packB],
        opcHomeDir: join(root, '.opc'),
        userHome: root,
        ref: 'dev',
        scope: 'global',
        targets: 'none',
      }),
    ).rejects.toThrow(/capability id 冲突/);
  });

  it('rejects duplicate pack ids', async () => {
    const root = await makeRoot();
    const packA = await makePack(root, { id: 'pack-a', capability: 'a' });
    const packB = await makePack(root, { id: 'pack-a', capability: 'b' });
    await expect(
      installCapabilities({
        repoRoot: packA,
        packs: [packB],
        opcHomeDir: join(root, '.opc'),
        userHome: root,
        ref: 'dev',
        scope: 'global',
        targets: 'none',
      }),
    ).rejects.toThrow(/能力包 id 重复/);
  });
});
