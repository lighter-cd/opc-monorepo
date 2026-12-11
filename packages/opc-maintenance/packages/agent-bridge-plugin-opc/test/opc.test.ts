import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createOpcMethods,
  normalizeOptions,
} from '../src/opc.js';

const roots: string[] = [];

async function makeMaintainer(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'opc-plugin-test-'));
  roots.push(root);
  const entry = join(root, 'dist', 'cli', 'opc-maintain.js');
  await mkdir(join(root, 'dist', 'cli'), { recursive: true });
  await writeFile(
    entry,
    `const [cmd] = process.argv.slice(2);
if (cmd === 'status') {
  console.log(JSON.stringify({ ok: true, command: 'status', result: { installed: { release: '0.2.0' } } }));
} else if (cmd === 'install') {
  console.log('OPC_DEPLOY ' + JSON.stringify({ phase: 'start', ref: 'dev', release: '0.2.0', scope: 'project' }));
  console.log('OPC_DEPLOY ' + JSON.stringify({ phase: 'install', ok: true, targets: ['opencode'], cli: true, scope: 'project' }));
  console.log('OPC_DEPLOY ' + JSON.stringify({ phase: 'done', ok: true }));
} else if (cmd === 'rollback') {
  console.log('OPC_DEPLOY ' + JSON.stringify({ phase: 'start', ref: 'dev', release: '0.2.0', scope: 'project' }));
  console.log('OPC_DEPLOY ' + JSON.stringify({ phase: 'done', ok: true }));
} else if (cmd === 'scan') {
  console.log(JSON.stringify({ ok: true, command: 'scan', result: { kind: 'scan', projects: [] } }));
} else if (cmd === 'profile') {
  console.log(JSON.stringify({ ok: true, command: 'profile', result: { project: process.argv[process.argv.indexOf('--project') + 1], profile: 'web-h5-php' } }));
} else if (cmd === 'forget') {
  console.log(JSON.stringify({ ok: true, command: 'forget', result: { kind: 'forget', apply: process.argv.includes('--apply'), allow: process.env.OPC_ALLOW_APPLY_FORGET === '1' } }));
} else {
  process.exit(2);
}
`,
  );
  return root;
}

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

describe('agent-bridge opc plugin methods', () => {
  it('requires maintainer_dir', () => {
    expect(() => normalizeOptions({})).toThrow(/maintainer_dir/);
  });

  it('runs status, install, scan, profile and forget through opc-maintain', async () => {
    const maintainerDir = await makeMaintainer();
    const methods = createOpcMethods({
      maintainerDir,
      packDir: '/tmp/pack',
      allowApplyForget: true,
    });
    const context = { grantedScopes: ['device:read', 'device:maintain'] };

    const status = await methods.invoke('capabilities.status', { scope: 'project' }, context);
    expect(status).toMatchObject({ ok: true, result: { installed: { release: '0.2.0' } } });

    const install = await methods.invoke(
      'capabilities.install',
      { ref: 'dev', commit: 'a'.repeat(40), scope: 'project' },
      context,
    );
    expect(install.ok).toBe(true);
    expect(install.result).toMatchObject({ release: '0.2.0', targets: ['opencode'] });

    const scan = await methods.invoke('projects.scan', {}, context);
    expect(scan).toMatchObject({ ok: true, result: { kind: 'scan' } });

    const profile = await methods.invoke(
      'projects.profile',
      { project: maintainerDir },
      context,
    );
    expect(profile).toMatchObject({ ok: true, result: { profile: 'web-h5-php' } });

    const forget = await methods.invoke(
      'projects.forget',
      { paths: [maintainerDir], apply: true },
      context,
    );
    expect(forget).toMatchObject({ ok: true, result: { apply: true, allow: true } });
  });

  it('rejects apply without local switch or device:maintain', async () => {
    const maintainerDir = await makeMaintainer();
    const deniedLocal = createOpcMethods({ maintainerDir, allowApplyForget: false });
    const local = await deniedLocal.invoke(
      'projects.forget',
      { paths: [maintainerDir], apply: true },
      { grantedScopes: ['device:read', 'device:maintain'] },
    );
    expect(local).toMatchObject({ ok: false, error: { code: 'permission_denied' } });

    const deniedScope = createOpcMethods({ maintainerDir, allowApplyForget: true });
    const scope = await deniedScope.invoke(
      'projects.forget',
      { paths: [maintainerDir], apply: true },
      { grantedScopes: ['device:read'] },
    );
    expect(scope).toMatchObject({ ok: false, error: { code: 'permission_denied' } });
  });
});
