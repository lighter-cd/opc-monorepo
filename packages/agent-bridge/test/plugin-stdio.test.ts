import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createStdioPlugin, inspectPluginPackage } from '../src/plugins/stdio.js';

const roots: string[] = [];

async function makePluginPackage(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'bridge-plugin-test-'));
  roots.push(root);
  const pkgDir = join(root, 'node_modules', 'fake-plugin');
  await mkdir(pkgDir, { recursive: true });
  await writeFile(
    join(pkgDir, 'package.json'),
    JSON.stringify({
      name: 'fake-plugin',
      version: '0.1.0',
      agentBridge: { id: 'fake', protocolVersion: 1, entry: 'plugin.js' },
    }),
  );
  await writeFile(
    join(pkgDir, 'plugin.js'),
    `
const readline = require('node:readline');
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
const send = (value) => process.stdout.write(JSON.stringify(value) + '\\n');
rl.on('line', (line) => {
  const message = JSON.parse(line);
  if (message.type === 'init') {
    send({ type: 'ready', id: 'fake', version: 1, descriptor: {
      methods: ['echo', 'crash'],
      scopes: { echo: 'device:read', crash: 'device:maintain' },
    }});
  } else if (message.type === 'invoke') {
    if (message.method === 'crash') process.exit(1);
    send({ type: 'result', requestId: message.requestId, ok: true,
      result: { method: message.method, params: message.params, context: message.context } });
  } else if (message.type === 'shutdown') {
    process.exit(0);
  }
});
rl.on('close', () => process.exit(0));
`,
  );
  return root;
}

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

describe('stdio plugin host', () => {
  it('handshakes, invokes and isolates a crashed plugin', async () => {
    const pluginDir = await makePluginPackage();
    const plugin = createStdioPlugin({
      id: 'fake',
      packageName: 'fake-plugin',
      pluginDir,
      bridgeVersion: '1.0.0',
    });
    expect(plugin.descriptor.id).toBe('fake');

    const result = await plugin.invoke(
      {
        type: 'plugin',
        plugin: 'fake',
        pluginVersion: 1,
        pluginMethod: 'echo',
        requestId: 'req_1',
        params: { hello: 'world' },
      },
      { grantedScopes: ['device:read'], timeoutMs: 5_000 },
    );
    expect(result).toMatchObject({
      ok: true,
      result: { method: 'echo', params: { hello: 'world' } },
    });
    expect(plugin.descriptor.methods).toEqual(['echo', 'crash']);
    expect(plugin.descriptor.scopes?.['echo']).toBe('device:read');

    const crashed = await plugin.invoke(
      {
        type: 'plugin',
        plugin: 'fake',
        pluginVersion: 1,
        pluginMethod: 'crash',
        requestId: 'req_2',
      },
      { grantedScopes: ['device:maintain'], timeoutMs: 5_000 },
    );
    expect(crashed).toMatchObject({ ok: false, error: { code: 'plugin_crashed' } });
    await plugin.close?.();
  });

  it('rejects a missing package and exposes an approval fingerprint', async () => {
    expect(() =>
      createStdioPlugin({ id: 'missing', packageName: 'missing-plugin' }),
    ).toThrow(/找不到插件包/);

    const pluginDir = await makePluginPackage();
    const info = inspectPluginPackage({
      id: 'fake',
      packageName: 'fake-plugin',
      pluginDir,
    });
    expect(info.entrySha256).toMatch(/^[0-9a-f]{64}$/);
    const content = await readFile(info.entry);
    const expected = createHash('sha256').update(content).digest('hex');
    expect(info.entrySha256).toBe(expected);
  });
});
