import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { doctorAgent } from '../src/core/doctor/agent.js';

const roots: string[] = [];

async function makeProject(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'opc-agent-doctor-'));
  roots.push(root);
  return root;
}

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function writeBase(project: string): Promise<void> {
  await writeFile(
    join(project, 'package.json'),
    JSON.stringify({
      engines: { node: '>=24' },
      dependencies: {
        next: '^16.0.0',
        react: '^19.0.0',
        '@anthropic-ai/claude-agent-sdk': '^0.3.300',
        '@modelcontextprotocol/server': '^2.0.0',
        ws: '^8.18.0',
      },
      devDependencies: { typescript: '^5.9.0', vitest: '^3.2.0' },
      scripts: {
        typecheck: 'tsc --noEmit',
        test: 'vitest run',
        build: 'tsc -p tsconfig.json',
      },
    }),
  );
  await writeFile(
    join(project, 'tsconfig.json'),
    JSON.stringify({ compilerOptions: { strict: true, module: 'NodeNext' } }),
  );
  await mkdir(join(project, 'src'), { recursive: true });
  await writeFile(join(project, 'src', 'server.ts'), 'export const app = {};\n');
  await writeFile(join(project, '.env.example'), 'ANTHROPIC_API_KEY=\nDATABASE_URL=\n');
  await writeFile(join(project, '.gitignore'), '.env\nnode_modules/\ndist/\n');
  await writeFile(join(project, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n');
}

describe('agent doctor', () => {
  it('reports a healthy Node/TypeScript agent project', async () => {
    const project = await makeProject();
    await writeBase(project);

    const report = await doctorAgent(project);
    expect(report.profile).toBe('node-ts-agent-web');
    expect(report.summary.error).toBe(0);
    expect(report.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'typescript-strict', status: 'ok' }),
        expect.objectContaining({ id: 'claude-agent-sdk', status: 'ok' }),
        expect.objectContaining({ id: 'mcp-sdk', status: 'ok' }),
        expect.objectContaining({ id: 'env-ignored', status: 'ok' }),
        expect.objectContaining({ id: 'bypass-permissions', status: 'ok' }),
        expect.objectContaining({ id: 'scripts', status: 'ok' }),
      ]),
    );
  });

  it('flags bypassPermissions, non-strict TypeScript, exposed env keys and missing ignore', async () => {
    const project = await makeProject();
    await writeBase(project);
    await writeFile(
      join(project, 'tsconfig.json'),
      JSON.stringify({ compilerOptions: { strict: false, module: 'ESNext' } }),
    );
    await writeFile(
      join(project, 'src', 'agent.ts'),
      "const options = { permissionMode: 'bypassPermissions' };\n",
    );
    await writeFile(join(project, '.env'), 'ANTHROPIC_API_KEY=sk-test\n');
    await writeFile(join(project, '.gitignore'), 'node_modules/\ndist/\n');
    await writeFile(join(project, '.env.example'), 'NEXT_PUBLIC_OPENAI_API_KEY=\n');

    const report = await doctorAgent(project);
    expect(report.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'typescript-strict', status: 'error' }),
        expect.objectContaining({ id: 'bypass-permissions', status: 'error' }),
        expect.objectContaining({ id: 'env-ignored', status: 'error' }),
        expect.objectContaining({ id: 'frontend-secret-prefix', status: 'error' }),
      ]),
    );
  });

  it('warns when the Claude Agent SDK is absent', async () => {
    const project = await makeProject();
    await writeFile(
      join(project, 'package.json'),
      JSON.stringify({
        dependencies: { fastify: '^5.0.0', openai: '^6.0.0' },
        devDependencies: { typescript: '^5.9.0' },
      }),
    );
    await writeFile(join(project, 'tsconfig.json'), '{"compilerOptions":{"strict":true}}\n');
    await mkdir(join(project, 'src'), { recursive: true });
    await writeFile(join(project, 'src', 'server.ts'), 'export const app = {};\n');

    const report = await doctorAgent(project);
    expect(report.profile).toBe('node-ts-agent-web');
    expect(report.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'claude-agent-sdk', status: 'warn' }),
      ]),
    );
  });
});
