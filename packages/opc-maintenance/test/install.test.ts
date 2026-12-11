import { cp, lstat, mkdir, mkdtemp, readFile, readlink, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { installCapabilities, rollbackCapabilities } from '../src/core/install.js';
import { readManifest } from '../src/core/manifest.js';
import { inspectStatus } from '../src/core/status.js';
import { sha256Directory } from '../src/util/fs.js';

const homes: string[] = [];
const originalDshHome = process.env['DSH_HOME'];

beforeAll(() => {
  delete process.env['DSH_HOME'];
});

afterAll(() => {
  if (originalDshHome === undefined) delete process.env['DSH_HOME'];
  else process.env['DSH_HOME'] = originalDshHome;
});

async function makeHome(): Promise<string> {
  const home = await mkdtemp(join(tmpdir(), 'opc-maint-test-'));
  homes.push(home);
  return home;
}

afterEach(async () => {
  for (const home of homes.splice(0)) {
    await rm(home, { recursive: true, force: true });
  }
});

interface PackOptions {
  ref?: string;
  commit?: string;
  version?: string;
}

async function makePack(
  home: string,
  options: PackOptions = {},
  name = 'pack',
): Promise<string> {
  const pack = join(home, name);
  const version = options.version ?? '0.2.0';
  const ref = options.ref ?? 'dev';
  const commit = options.commit ?? 'dev';
  await mkdir(join(pack, 'dist', 'cli'), { recursive: true });
  await mkdir(join(pack, 'dist', 'mcp'), { recursive: true });
  await mkdir(join(pack, 'skills', 'project-discovery'), { recursive: true });
  await mkdir(join(pack, 'skills', 'opc-capabilities'), { recursive: true });
  await writeFile(join(pack, 'dist', 'cli', 'project-scan.js'), '// scan\n');
  await writeFile(join(pack, 'dist', 'cli', 'project-forget.js'), '// forget\n');
  await writeFile(join(pack, 'dist', 'mcp', 'server.js'), '// mcp\n');
  await writeFile(join(pack, 'skills', 'project-discovery', 'SKILL.md'), '# OPC_PROJECT project-scan.js\n');
  await writeFile(join(pack, 'skills', 'opc-capabilities', 'SKILL.md'), '# opc capabilities\n');
  const discoveryHash = await sha256Directory(join(pack, 'skills', 'project-discovery'));
  const capabilitiesHash = await sha256Directory(join(pack, 'skills', 'opc-capabilities'));
  await writeFile(
    join(pack, 'manifest.json'),
    JSON.stringify({
      schemaVersion: 2,
      pack: {
        id: 'opc-capabilities',
        version,
        ref,
        commit,
        minNode: '24',
        builtAt: '2026-12-02T00:00:00.000Z',
      },
      capabilities: [
        {
          id: 'project-scan',
          kind: 'cli',
          version,
          entry: 'dist/cli/project-scan.js',
          targets: ['cli'],
        },
        {
          id: 'project-forget',
          kind: 'cli',
          version,
          entry: 'dist/cli/project-forget.js',
          targets: ['cli'],
        },
        {
          id: 'opc-projects',
          kind: 'mcp',
          version,
          entry: 'dist/mcp/server.js',
          targets: ['claude-code', 'codex', 'opencode', 'deepseek-harness', 'codebuddy'],
          tools: ['scan_projects', 'capability_status'],
        },
        {
          id: 'project-discovery',
          kind: 'skill',
          version,
          path: 'skills/project-discovery',
          sha256: discoveryHash,
          targets: ['claude-code', 'codex', 'opencode', 'deepseek-harness', 'codebuddy'],
        },
        {
          id: 'opc-capabilities',
          kind: 'skill',
          version,
          path: 'skills/opc-capabilities',
          sha256: capabilitiesHash,
          targets: ['claude-code', 'codex', 'opencode', 'deepseek-harness', 'codebuddy'],
        },
      ],
    }),
  );
  return pack;
}

describe('opc-maintain install', () => {
  it('reads a v2 pack, installs CLI and assistant targets, and reports status', async () => {
    const home = await makeHome();
    const pack = await makePack(home);
    await mkdir(join(home, '.codebuddy'), { recursive: true });
    await mkdir(join(home, '.config', 'opencode'), { recursive: true });
    const opcHomeDir = join(home, '.opc');

    const lines: string[] = [];
    const result = await installCapabilities({
      repoRoot: pack,
      opcHomeDir,
      userHome: home,
      ref: 'dev',
      scope: 'global',
      targets: 'auto',
      nodePath: process.execPath,
      emit: (line) => lines.push(line),
      now: () => '2026-12-02T00:00:00.000Z',
    });

    expect(result.status.schemaVersion).toBe(2);
    expect(result.status.pack?.id).toBe('opc-capabilities');
    expect(result.status.releaseDir).toBe(join(opcHomeDir, 'releases', 'dev'));
    expect(lines.some((line) => line.includes('"phase":"done"'))).toBe(true);
    const currentPath = join(opcHomeDir, 'current');
    const currentInfo = await lstat(currentPath);
    if (currentInfo.isSymbolicLink()) {
      expect(await readlink(currentPath)).toBe(result.status.releaseDir);
    } else {
      expect(currentInfo.isDirectory()).toBe(true);
    }
    expect(result.status.targets.cli).toBe(true);
    expect(Object.keys(result.status.targets.assistants).sort()).toEqual([
      'codebuddy',
      'opencode',
    ]);
    expect(
      result.status.targets.assistants['opencode']?.skills?.map((skill) => skill.id).sort(),
    ).toEqual(['opc-capabilities', 'project-discovery']);

    const status = await inspectStatus(opcHomeDir);
    expect(status.ok).toBe(true);

    const buddyMcp = JSON.parse(
      await readFile(join(home, '.codebuddy', '.mcp.json'), 'utf8'),
    ) as { mcpServers: Record<string, unknown> };
    expect(buddyMcp.mcpServers['opc-projects']).toBeDefined();

    const opencode = JSON.parse(
      await readFile(join(home, '.config', 'opencode', 'opencode.json'), 'utf8'),
    ) as {
      mcp: {
        servers: Record<
          string,
          { type?: string; command?: string[]; environment?: Record<string, string> }
        >;
      };
    };
    expect(opencode.mcp.servers['opc-projects']?.type).toBe('local');
    expect(opencode.mcp.servers['opc-projects']?.command?.[0]).toBe(process.execPath);

    const skillDir = join(home, '.codebuddy', 'skills', 'project-discovery');
    expect(await readFile(join(skillDir, 'SKILL.md'), 'utf8')).toContain('OPC_PROJECT');
    expect((await lstat(skillDir)).isDirectory()).toBe(true);

    const shimInfo = await lstat(join(opcHomeDir, 'bin', 'project-scan'));
    expect(shimInfo.isSymbolicLink() || shimInfo.isFile()).toBe(true);
  });

  it('installs DeepSeek Harness skill and MCP patch idempotently', async () => {
    const home = await makeHome();
    const pack = await makePack(home);
    const dshHome = join(home, '.dsh');
    const patchPath = join(dshHome, 'cordis.patch.yml');
    await mkdir(dshHome, { recursive: true });
    await writeFile(patchPath, '- id: existing\n  name: "@deepseek-ai/dsh-base"\n');

    const previous = process.env['DSH_HOME'];
    process.env['DSH_HOME'] = dshHome;
    try {
      const install = () =>
        installCapabilities({
          repoRoot: pack,
          opcHomeDir: join(home, '.opc'),
          userHome: home,
          ref: 'dev',
          scope: 'global',
          targets: 'cli,deepseek-harness',
          nodePath: 'C:\\Program Files\\nodejs\\node.exe',
          now: () => '2026-12-02T00:00:00.000Z',
        });

      const result = await install();
      const target = result.status.targets.assistants['deepseek-harness'];
      expect(target?.skill?.ok).toBe(true);
      expect(target?.mcp?.ok).toBe(true);

      const patch = await readFile(patchPath, 'utf8');
      expect(patch).toContain('- id: existing');
      expect(patch).toContain('mcp-opc-projects');
      expect(patch).toContain('serverName: opc-projects');
      expect(patch).toContain('transport: stdio');

      await install();
      const again = await readFile(patchPath, 'utf8');
      expect(again.match(/- id: mcp-opc-projects/g)).toHaveLength(1);
    } finally {
      if (previous === undefined) delete process.env['DSH_HOME'];
      else process.env['DSH_HOME'] = previous;
    }
  });

  it('defaults dev refs to project scope', async () => {
    const home = await makeHome();
    const pack = await makePack(home);
    const projectDir = join(home, 'project');
    await mkdir(projectDir, { recursive: true });
    await writeFile(
      join(projectDir, 'opencode.json'),
      JSON.stringify({
        model: 'test/model',
        mcp: { servers: { other: { type: 'local', command: ['other'] } } },
      }),
    );

    const result = await installCapabilities({
      repoRoot: pack,
      userHome: home,
      ref: 'dev',
      projectDir,
      targets: 'cli,opencode',
      nodePath: process.execPath,
      now: () => '2026-12-02T00:00:00.000Z',
    });

    expect(result.status.scope).toBe('project');
    expect(result.status.projectDir).toBe(projectDir);
    expect(result.status.releaseDir).toBe(join(projectDir, '.opc', 'releases', 'dev'));

    const projectOpc = join(projectDir, '.opc');
    expect(await readFile(join(projectOpc, '.gitignore'), 'utf8')).toBe('*\n');
    const shim = await lstat(join(projectOpc, 'bin', 'project-scan'));
    expect(shim.isSymbolicLink() || shim.isFile()).toBe(true);

    const opencode = JSON.parse(await readFile(join(projectDir, 'opencode.json'), 'utf8')) as {
      model?: string;
      mcp: { servers: Record<string, { command?: string[] }> };
    };
    expect(opencode.model).toBe('test/model');
    expect(opencode.mcp.servers['other']?.command).toEqual(['other']);
    expect(opencode.mcp.servers['opc-projects']?.command?.[1]).toContain(
      join(projectOpc, 'current', 'dist', 'mcp', 'server.js'),
    );

    await expect(lstat(join(home, '.config', 'opencode', 'opencode.json'))).rejects.toThrow();
    await expect(lstat(join(home, '.opc'))).rejects.toThrow();
  });

  it('refuses a project-scope release over an existing dev install without force', async () => {
    const home = await makeHome();
    const devPack = await makePack(home, { ref: 'dev', version: '0.2.0' }, 'dev-pack');
    const releasePack = await makePack(
      home,
      { ref: 'v0.2.0', version: '0.2.0', commit: 'a'.repeat(40) },
      'release-pack',
    );
    const projectDir = join(home, 'project');
    await mkdir(projectDir, { recursive: true });
    await installCapabilities({
      repoRoot: devPack,
      userHome: home,
      ref: 'dev',
      projectDir,
      targets: 'cli,opencode',
      nodePath: process.execPath,
    });

    await expect(
      installCapabilities({
        repoRoot: releasePack,
        userHome: home,
        ref: 'v0.2.0',
        commit: 'a'.repeat(40),
        projectDir,
        scope: 'project',
        targets: 'cli,opencode',
        nodePath: process.execPath,
      }),
    ).rejects.toThrow(/dev.*--force|--force/);

    const stillDev = JSON.parse(
      await readFile(join(projectDir, '.opc', 'installed.json'), 'utf8'),
    ) as { ref?: string };
    expect(stillDev.ref).toBe('dev');

    const forced = await installCapabilities({
      repoRoot: releasePack,
      userHome: home,
      ref: 'v0.2.0',
      commit: 'a'.repeat(40),
      projectDir,
      scope: 'project',
      force: true,
      targets: 'cli,opencode',
      nodePath: process.execPath,
    });
    expect(forced.status.ref).toBe('v0.2.0');
  });

  it('defaults release refs to global scope', async () => {
    const home = await makeHome();
    const pack = await makePack(home, {
      ref: 'v0.2.0',
      version: '0.2.0',
      commit: 'b'.repeat(40),
    });
    await mkdir(join(home, '.config', 'opencode'), { recursive: true });
    const result = await installCapabilities({
      repoRoot: pack,
      opcHomeDir: join(home, '.opc'),
      userHome: home,
      ref: 'v0.2.0',
      commit: 'b'.repeat(40),
      targets: 'cli,opencode',
      nodePath: process.execPath,
      now: () => '2026-12-02T00:00:00.000Z',
    });
    expect(result.status.scope).toBe('global');
    expect(result.status.projectDir).toBeUndefined();
    expect(await readFile(join(home, '.config', 'opencode', 'opencode.json'), 'utf8')).toContain(
      'opc-projects',
    );
  });

  it('can roll back to an older release directory', async () => {
    const home = await makeHome();
    const pack = await makePack(home);
    await mkdir(join(home, '.codebuddy'), { recursive: true });
    const opcHomeDir = join(home, '.opc');
    const result = await installCapabilities({
      repoRoot: pack,
      opcHomeDir,
      userHome: home,
      ref: 'dev',
      scope: 'global',
      targets: 'auto',
      nodePath: process.execPath,
      now: () => '2026-12-02T00:00:00.000Z',
    });
    const oldRelease = join(opcHomeDir, 'releases', 'old');
    await cp(result.status.releaseDir, oldRelease, { recursive: true });

    const rolled = await rollbackCapabilities({
      opcHomeDir,
      userHome: home,
      to: 'old',
      nodePath: process.execPath,
      now: () => '2026-12-02T01:00:00.000Z',
    });
    expect(rolled.status.releaseDir).toBe(oldRelease);
    expect(await readlink(join(opcHomeDir, 'current'))).toBe(oldRelease);
  });

  it('rejects a manifest commit mismatch', async () => {
    const home = await makeHome();
    const repo = join(home, 'repo');
    await mkdir(repo, { recursive: true });
    await writeFile(
      join(repo, 'manifest.json'),
      JSON.stringify({
        schemaVersion: 1,
        release: '9.9.9',
        ref: 'v9',
        commit: 'a'.repeat(40),
        minNode: '24',
        capabilities: [],
      }),
    );
    const manifest = await readManifest(repo);
    expect(manifest?.release).toBe('9.9.9');
    await expect(
      installCapabilities({
        repoRoot: repo,
        opcHomeDir: join(home, '.opc'),
        userHome: home,
        ref: 'b'.repeat(40),
        commit: 'b'.repeat(40),
        scope: 'global',
        targets: 'none',
      }),
    ).rejects.toThrow(/不一致/);
  });

  it('rejects a tampered skill directory', async () => {
    const home = await makeHome();
    const pack = await makePack(home);
    const manifest = JSON.parse(await readFile(join(pack, 'manifest.json'), 'utf8')) as {
      capabilities: Array<{ id: string; sha256?: string }>;
    };
    const discovery = manifest.capabilities.find((item) => item.id === 'project-discovery');
    expect(discovery?.sha256).toBeTruthy();
    await writeFile(join(pack, 'skills', 'project-discovery', 'SKILL.md'), '# tampered\n');
    await expect(
      installCapabilities({
        repoRoot: pack,
        opcHomeDir: join(home, '.opc'),
        userHome: home,
        ref: 'dev',
        scope: 'global',
        targets: 'none',
      }),
    ).rejects.toThrow(/sha256/);
  });
});

async function makeProfilePack(home: string): Promise<string> {
  const pack = join(home, 'profile-pack');
  const version = '0.3.0';
  await mkdir(join(pack, 'dist', 'cli'), { recursive: true });
  await mkdir(join(pack, 'dist', 'mcp'), { recursive: true });
  await mkdir(join(pack, 'skills', 'zh-cn', 'lnmp-docker'), { recursive: true });
  await mkdir(join(pack, 'skills', 'en', 'lnmp-docker'), { recursive: true });
  await writeFile(join(pack, 'dist', 'cli', 'project-scan.js'), '// scan\n');
  await writeFile(join(pack, 'dist', 'mcp', 'server.js'), '// mcp\n');
  await writeFile(join(pack, 'skills', 'zh-cn', 'lnmp-docker', 'SKILL.md'), '# 中文 skill\n');
  await writeFile(join(pack, 'skills', 'en', 'lnmp-docker', 'SKILL.md'), '# English skill\n');
  const zhHash = await sha256Directory(join(pack, 'skills', 'zh-cn', 'lnmp-docker'));
  const enHash = await sha256Directory(join(pack, 'skills', 'en', 'lnmp-docker'));
  await writeFile(
    join(pack, 'manifest.json'),
    JSON.stringify({
      schemaVersion: 2,
      pack: { id: 'opc-capabilities', version, ref: 'dev', commit: 'dev', minNode: '24' },
      profiles: {
        'web-h5-php': { capabilities: ['lnmp-docker'] },
      },
      capabilities: [
        { id: 'project-scan', kind: 'cli', version, entry: 'dist/cli/project-scan.js', targets: ['cli'] },
        {
          id: 'opc-projects',
          kind: 'mcp',
          version,
          entry: 'dist/mcp/server.js',
          targets: ['claude-code', 'codex', 'opencode', 'codebuddy'],
          tools: ['scan_projects', 'capability_status'],
        },
        {
          id: 'lnmp-docker',
          kind: 'skill',
          version,
          path: 'skills/zh-cn/lnmp-docker',
          sha256: zhHash,
          locales: { en: { path: 'skills/en/lnmp-docker', sha256: enHash } },
          targets: ['claude-code', 'codex', 'opencode', 'codebuddy'],
        },
      ],
    }),
  );
  return pack;
}

describe('opc-maintain profiles and project scope', () => {
  it('installs only the profile skills, in the requested locale, at project level', async () => {
    const home = await makeHome();
    const pack = await makeProfilePack(home);
    const project = join(home, 'project');
    await mkdir(project, { recursive: true });
    const opcHomeDir = join(project, '.opc');

    const result = await installCapabilities({
      repoRoot: pack,
      opcHomeDir,
      userHome: home,
      ref: 'dev',
      scope: 'project',
      projectDir: project,
      targets: 'opencode,claude-code,codex,codebuddy',
      profile: 'web-h5-php',
      locale: 'en',
      nodePath: process.execPath,
    });

    expect(result.status.profile).toBe('web-h5-php');
    expect(result.status.locale).toBe('en');
    expect(result.status.capabilities).toEqual(
      expect.arrayContaining(['dist/cli/project-scan.js', 'skills/en/lnmp-docker']),
    );
    expect(result.status.capabilities).not.toContain('skills/zh-cn/lnmp-docker');

    expect(await readFile(join(project, '.opencode', 'skills', 'lnmp-docker', 'SKILL.md'), 'utf8')).toContain('English');
    expect(await readFile(join(project, '.claude', 'skills', 'lnmp-docker', 'SKILL.md'), 'utf8')).toContain('English');
    expect(await readFile(join(project, '.agents', 'skills', 'lnmp-docker', 'SKILL.md'), 'utf8')).toContain('English');
    expect(await readFile(join(project, '.codebuddy', 'skills', 'lnmp-docker', 'SKILL.md'), 'utf8')).toContain('English');

    const claudeMcp = JSON.parse(await readFile(join(project, '.mcp.json'), 'utf8')) as {
      mcpServers: Record<string, unknown>;
    };
    expect(claudeMcp.mcpServers['opc-projects']).toBeDefined();
    const codebuddyMcp = JSON.parse(await readFile(join(project, '.mcp.json'), 'utf8')) as {
      mcpServers: Record<string, unknown>;
    };
    expect(codebuddyMcp.mcpServers['opc-projects']).toBeDefined();
    const codexConfig = await readFile(join(project, '.codex', 'config.toml'), 'utf8');
    expect(codexConfig).toContain('[mcp_servers.opc-projects]');
  });
});
