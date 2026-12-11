import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { planCEngineBuild, runCEngineBuild } from '../src/core/build/c-engine-build.js';
import { createBrokenCEngineProject, createCEngineProject } from './helpers/c-engine.js';

const roots: string[] = [];

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function project(): Promise<string> {
  const root = await createCEngineProject();
  roots.push(root);
  return root;
}

describe('C engine Docker build planning', () => {
  it('plans an image build', async () => {
    const root = await project();
    const result = await runCEngineBuild({ project: root, action: 'image' });
    expect(result.dryRun).toBe(true);
    expect(result.plan.dockerfile).toBe('docker/Dockerfile');
    expect(result.plan.commands[0]?.argv.slice(0, 5)).toEqual([
      'docker',
      'build',
      '-t',
      'opc-c-engine:local',
      '-f',
    ]);
  });

  it('plans Debug build inside Docker', async () => {
    const root = await project();
    const plan = await planCEngineBuild({ project: root, action: 'build', jobs: 4 });
    const argv = plan.commands[0]?.argv ?? [];
    expect(argv[0]).toBe('docker');
    expect(argv[1]).toBe('run');
    expect(argv).toContain('--rm');
    expect(argv).toContain(`${root}:/work`);
    expect(argv.at(-1)).toContain('cmake -S . -B build/debug');
    expect(argv.at(-1)).toContain('cmake --build build/debug -j 4');
  });

  it('plans test, analyze, release and shaders', async () => {
    const root = await project();
    const testPlan = await planCEngineBuild({ project: root, action: 'test' });
    expect(testPlan.commands[0]?.argv.at(-1)).toContain('ctest --test-dir build/debug');

    const analyzePlan = await planCEngineBuild({ project: root, action: 'analyze' });
    expect(analyzePlan.commands[0]?.argv.at(-1)).toContain('cppcheck');

    const releasePlan = await planCEngineBuild({ project: root, action: 'release' });
    expect(releasePlan.commands[0]?.argv.at(-1)).toContain('build/release');
    expect(releasePlan.commands[0]?.argv.at(-1)).toContain('cmake --install');

    const shaderPlan = await planCEngineBuild({ project: root, action: 'shaders' });
    expect(shaderPlan.commands[0]?.argv.at(-1)).toContain('sdshadercross -DPLATFORM_VULKAN');
  });

  it('blocks cleanup-gated actions when the doctor has errors', async () => {
    const root = await createBrokenCEngineProject();
    roots.push(root);
    await expect(planCEngineBuild({ project: root, action: 'test' })).rejects.toThrow(
      /阻断项/,
    );
  });

  it('rejects an image build without a Dockerfile', async () => {
    const root = await createBrokenCEngineProject();
    roots.push(root);
    await expect(planCEngineBuild({ project: root, action: 'image' })).rejects.toThrow(
      /Dockerfile/,
    );
  });

  it('executes Docker only with --confirm', async () => {
    const root = await project();
    const fakeBin = await mkdtemp(join(tmpdir(), 'opc-fake-docker-'));
    roots.push(fakeBin);
    const fakeDocker = join(fakeBin, 'docker');
    await writeFile(fakeDocker, '#!/bin/sh\necho "fake-docker $@"\n', { mode: 0o755 });
    await chmod(fakeDocker, 0o755);
    const previous = process.env['PATH'];
    process.env['PATH'] = `${fakeBin}:${previous ?? ''}`;
    try {
      const result = await runCEngineBuild({ project: root, action: 'build', confirm: true });
      expect(result.dryRun).toBe(false);
      expect(result.results?.[0]?.stdout).toContain('fake-docker run --rm');
    } finally {
      if (previous === undefined) delete process.env['PATH'];
      else process.env['PATH'] = previous;
    }
  });
});
