import { rm } from 'node:fs/promises';
import { afterEach, describe, expect, it } from 'vitest';
import { doctorCEngine } from '../src/core/doctor/c-engine.js';
import { createBrokenCEngineProject, createCEngineProject } from './helpers/c-engine.js';

const roots: string[] = [];

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

describe('C engine doctor', () => {
  it('reports a healthy C/SDL3 Docker project', async () => {
    const project = await createCEngineProject();
    roots.push(project);

    const report = await doctorCEngine(project);
    expect(report.profile).toBe('c-graphics-engine');
    expect(report.summary.error).toBe(0);
    expect(report.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'cmake', status: 'ok' }),
        expect.objectContaining({ id: 'c-language', status: 'ok' }),
        expect.objectContaining({ id: 'c-standard', status: 'ok' }),
        expect.objectContaining({ id: 'sdl3', status: 'ok' }),
        expect.objectContaining({ id: 'sanitizers', status: 'ok' }),
        expect.objectContaining({ id: 'docker', status: 'ok' }),
        expect.objectContaining({ id: 'clang-tidy-config', status: 'ok' }),
        expect.objectContaining({ id: 'tests', status: 'ok' }),
        expect.objectContaining({ id: 'gitignore', status: 'ok' }),
      ]),
    );
  });

  it('flags missing Docker, sanitizers and ignore rules', async () => {
    const project = await createBrokenCEngineProject();
    roots.push(project);

    const report = await doctorCEngine(project);
    expect(report.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'sanitizers', status: 'error' }),
        expect.objectContaining({ id: 'docker', status: 'error' }),
        expect.objectContaining({ id: 'clang-tidy-config', status: 'warn' }),
        expect.objectContaining({ id: 'gitignore', status: 'warn' }),
      ]),
    );
  });
});
