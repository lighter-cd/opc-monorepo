import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { handleRequest } from '../src/mcp/handler.js';
import { createCEngineProject } from './helpers/c-engine.js';

const roots: string[] = [];

async function makeHome(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'opc-mcp-test-'));
  roots.push(root);
  return root;
}

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

describe('opc-projects MCP', () => {
  it('exposes scan_projects and capability_status', async () => {
    const init = await handleRequest({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2024-11-05' },
    });
    expect(init?.result).toEqual(
      expect.objectContaining({
        capabilities: expect.any(Object),
        serverInfo: expect.objectContaining({ name: 'opc-projects' }),
      }),
    );

    const listed = await handleRequest({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    const tools = (listed?.result as { tools: Array<{ name: string }> }).tools;
    expect(tools.map((tool) => tool.name)).toEqual([
      'scan_projects',
      'capability_status',
      'detect_project_profile',
      'game_doctor',
      'agent_doctor',
      'c_engine_doctor',
    ]);
  });

  it('runs agent_doctor through MCP', async () => {
    const home = await makeHome();
    await writeFile(
      join(home, 'package.json'),
      JSON.stringify({
        dependencies: { fastify: '^5.0.0', '@anthropic-ai/claude-agent-sdk': '^0.3.300' },
        devDependencies: { typescript: '^5.9.0' },
      }),
    );
    await writeFile(join(home, 'tsconfig.json'), '{"compilerOptions":{"strict":true}}\n');
    await mkdir(join(home, 'src'), { recursive: true });
    await writeFile(join(home, 'src', 'server.ts'), 'export const app = {};\n');

    const called = await handleRequest({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'agent_doctor', arguments: { project: home } },
    });
    const content = (called?.result as { content: Array<{ text: string }> }).content;
    const report = JSON.parse(content[0]?.text ?? '{}') as { profile: string; summary: { error: number } };
    expect(report.profile).toBe('node-ts-agent-web');
    expect(report.summary.error).toBe(0);
  });

  it('runs c_engine_doctor through MCP', async () => {
    const project = await createCEngineProject();
    roots.push(project);

    const called = await handleRequest({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: { name: 'c_engine_doctor', arguments: { project } },
    });
    const content = (called?.result as { content: Array<{ text: string }> }).content;
    const report = JSON.parse(content[0]?.text ?? '{}') as {
      profile: string;
      summary: { error: number };
    };
    expect(report.profile).toBe('c-graphics-engine');
    expect(report.summary.error).toBe(0);
  });

  it('reads v2 installed.json without an installer', async () => {
    const home = await makeHome();
    const opcHome = join(home, '.opc');
    const releaseDir = join(opcHome, 'releases', '0.2.0');
    await mkdir(join(releaseDir, 'dist', 'mcp'), { recursive: true });
    await mkdir(join(releaseDir, 'skills', 'project-discovery'), { recursive: true });
    await mkdir(join(opcHome, 'bin'), { recursive: true });
    await writeFile(join(releaseDir, 'dist', 'mcp', 'server.js'), '// mcp\n');
    await writeFile(join(releaseDir, 'skills', 'project-discovery', 'SKILL.md'), '# skill\n');
    await writeFile(join(opcHome, 'bin', 'project-scan'), '// shim\n');
    await writeFile(
      join(opcHome, 'installed.json'),
      JSON.stringify({
        schemaVersion: 2,
        version: '0.2.0',
        release: '0.2.0',
        ref: 'v0.2.0',
        commit: 'a'.repeat(40),
        releaseDir,
        installedAt: '2026-12-02T00:00:00.000Z',
        scope: 'global',
        targets: { cli: true, assistants: {} },
        capabilities: ['dist/mcp/server.js', 'skills/project-discovery'],
        minNode: '24',
        pack: { id: 'opc-capabilities', version: '0.2.0', ref: 'v0.2.0', commit: 'a'.repeat(40) },
        maintainer: { id: 'opc-maintenance', version: '0.1.0' },
      }),
    );

    const previous = process.env['OPC_HOME'];
    process.env['OPC_HOME'] = opcHome;
    try {
      const called = await handleRequest({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'capability_status', arguments: {} },
      });
      const content = (called?.result as { content: Array<{ text: string }> }).content;
      const report = JSON.parse(content[0]?.text ?? '{}') as {
        ok: boolean;
        installed: { pack?: { id?: string } };
      };
      expect(report.ok).toBe(true);
      expect(report.installed.pack?.id).toBe('opc-capabilities');
    } finally {
      if (previous === undefined) delete process.env['OPC_HOME'];
      else process.env['OPC_HOME'] = previous;
    }
  });
});
