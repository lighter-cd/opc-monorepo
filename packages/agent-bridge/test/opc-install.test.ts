import { lstat, mkdir, mkdtemp, readFile, readlink, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  installOpcPlan,
  resolveOpcInstallPlan,
  resolveOpcRoot,
  selectLatestTgz,
} from '../src/plugins/opc-install.js';

const roots: string[] = [];

async function temp(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  roots.push(dir);
  return dir;
}

async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

async function writeFileAt(path: string, body = ''): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, body, 'utf8');
}

async function makeMonorepo(): Promise<{
  root: string;
  base: string;
  pluginDir: string;
  maintenanceDir: string;
  capabilitiesDir: string;
}> {
  const root = await temp('opc-install-root-');
  const base = await temp('opc-install-base-');
  const pluginDir = join(root, 'packages', 'opc-maintenance', 'packages', 'agent-bridge-plugin-opc');
  const maintenanceDir = join(root, 'packages', 'opc-maintenance');
  const capabilitiesDir = join(root, 'packages', 'opc-capabilities');

  await writeJson(join(pluginDir, 'package.json'), {
    name: '@opc/agent-bridge-plugin-opc',
    version: '0.1.1',
    agentBridge: { id: 'opc', protocolVersion: 1, entry: 'dist/plugin.js' },
  });
  await writeFileAt(join(pluginDir, 'dist', 'plugin.js'), '// plugin\n');
  await writeJson(join(maintenanceDir, 'package.json'), {
    name: '@opc/maintenance',
    version: '0.1.1',
  });
  await writeFileAt(join(maintenanceDir, 'dist', 'cli', 'opc-maintain.js'), '// maintain\n');
  await writeJson(join(capabilitiesDir, 'package.json'), {
    name: '@opc/capabilities',
    version: '0.2.1',
  });
  await writeJson(join(capabilitiesDir, 'manifest.json'), {
    schemaVersion: 2,
    pack: { id: 'opc-capabilities', version: '0.2.1', ref: 'dev', commit: 'dev', minNode: '24' },
    capabilities: [],
  });
  await writeFileAt(join(capabilitiesDir, 'dist', 'cli', 'project-scan.js'), '// scan\n');
  await writeFileAt(join(capabilitiesDir, 'dist', 'mcp', 'server.js'), '// mcp\n');
  await mkdir(join(capabilitiesDir, 'skills'), { recursive: true });
  await writeFileAt(join(capabilitiesDir, 'README.md'), '# capabilities\n');

  return { root, base, pluginDir, maintenanceDir, capabilitiesDir };
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('opc plugin installer', () => {
  it('dev 模式使用源目录软链，能力包只软链 dist/skills', async () => {
    const { root, base, pluginDir, maintenanceDir, capabilitiesDir } = await makeMonorepo();
    const plan = await resolveOpcInstallPlan({ root, dev: true, baseDir: base });

    expect(plan.mode).toBe('dev');
    expect(plan.plugin).toMatchObject({ version: '0.1.1', path: pluginDir });
    expect(plan.maintenance).toMatchObject({ version: '0.1.1', path: maintenanceDir });
    expect(plan.capabilities).toMatchObject({ version: '0.2.1', path: capabilitiesDir });

    await installOpcPlan(plan);

    expect((await lstat(plan.pluginTarget)).isSymbolicLink()).toBe(true);
    expect(await readlink(plan.pluginTarget)).toBe(pluginDir);
    expect((await lstat(plan.maintenanceTarget)).isSymbolicLink()).toBe(true);
    expect(await readlink(plan.maintenanceTarget)).toBe(maintenanceDir);

    expect((await lstat(plan.packTarget)).isDirectory()).toBe(true);
    expect((await lstat(join(plan.packTarget, 'dist'))).isSymbolicLink()).toBe(true);
    expect(await readlink(join(plan.packTarget, 'dist'))).toBe(join(capabilitiesDir, 'dist'));
    expect(await readFile(join(plan.packTarget, 'manifest.json'), 'utf8')).toContain('opc-capabilities');
    expect((await lstat(join(plan.packTarget, 'dist'))).isSymbolicLink()).toBe(true);
  });

  it('packed 模式从 dist 选择最高版本 tgz', async () => {
    const { root, base } = await makeMonorepo();
    for (const name of [
      'opc-agent-bridge-plugin-opc-0.1.1.tgz',
      'opc-agent-bridge-plugin-opc-0.1.2.tgz',
      'opc-maintenance-0.1.1.tgz',
      'opc-maintenance-0.1.2.tgz',
      'opc-capabilities-0.2.1.tgz',
      'opc-capabilities-0.2.2.tgz',
    ]) {
      await writeFileAt(join(root, 'dist', name));
    }

    const plan = await resolveOpcInstallPlan({ root, dev: false, baseDir: base });
    expect(plan.mode).toBe('packed');
    expect(plan.plugin.version).toBe('0.1.2');
    expect(plan.maintenance.version).toBe('0.1.2');
    expect(plan.capabilities.version).toBe('0.2.2');
    expect(plan.plugin.path).toBe(
      resolve(root, 'dist', 'opc-agent-bridge-plugin-opc-0.1.2.tgz'),
    );
  });

  it('selectLatestTgz 忽略不匹配文件，缺失时报错', async () => {
    const dir = await temp('opc-install-dist-');
    await writeFileAt(join(dir, 'opc-hub-0.1.1.tgz'));
    await writeFileAt(join(dir, 'opc-maintenance-0.1.1.tgz'));
    await expect(selectLatestTgz(dir, 'opc-maintenance')).resolves.toMatchObject({
      version: '0.1.1',
    });
    await expect(selectLatestTgz(dir, 'opc-capabilities')).rejects.toThrow(
      '未找到构建产物',
    );
  });

  it('resolveOpcRoot 拒绝无效 --from', () => {
    const invalid = join(tmpdir(), 'not-an-opc-monorepo');
    expect(() => resolveOpcRoot(invalid)).toThrow('--from 不是 OPC monorepo 根目录');
  });
});
