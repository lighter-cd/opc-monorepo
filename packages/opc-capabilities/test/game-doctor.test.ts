import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { doctorGame } from '../src/core/doctor/game.js';

const roots: string[] = [];

async function makeProject(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'opc-doctor-test-'));
  roots.push(root);
  return root;
}

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function h5Project(): Promise<string> {
  const project = await makeProject();
  await writeFile(
    join(project, 'package.json'),
    JSON.stringify({ dependencies: { 'pixi.js': '^8.23.0' }, devDependencies: { vite: '^8' }, scripts: { build: 'vite build' } }),
  );
  await writeFile(join(project, 'vite.config.ts'), 'export default {}\n');
  await writeFile(join(project, 'index.html'), '<div id="app"></div>\n');
  await mkdir(join(project, 'src'), { recursive: true });
  await writeFile(join(project, 'src', 'main.ts'), 'import "pixi.js";\n');
  return project;
}

async function minigameProject(provider: 'wechat' | 'douyin'): Promise<string> {
  const project = await makeProject();
  const appid = provider === 'wechat' ? 'wx123' : 'tt123';
  await writeFile(join(project, 'project.config.json'), JSON.stringify({ appid, compileType: 'game' }));
  await writeFile(join(project, 'game.json'), '{"deviceOrientation":"portrait"}\n');
  await writeFile(join(project, 'package.json'), JSON.stringify({ dependencies: { 'pixi.js': '^8.23.0' } }));
  await writeFile(join(project, provider === 'wechat' ? 'weapp-adapter.js' : 'tt-adapter.js'), '// adapter\n');
  return project;
}

describe('game doctor', () => {
  it('passes a healthy PixiJS H5 project', async () => {
    const project = await h5Project();
    const report = await doctorGame(project);
    expect(report.provider).toBe('h5');
    expect(report.pixijsVersion).toBe('^8.23.0');
    expect(report.checks.find((item) => item.id === 'pixijs-version')?.status).toBe('ok');
    expect(report.checks.find((item) => item.id === 'h5-entry')?.status).toBe('ok');
    expect(report.summary.error).toBe(0);
  });

  it('checks WeChat mini game adapter order and platform files', async () => {
    const project = await minigameProject('wechat');
    await writeFile(
      join(project, 'game.js'),
      'require("./weapp-adapter")\nimport "pixi.js"\nimport "pixi.js/unsafe-eval"\n',
    );
    const report = await doctorGame(project);
    expect(report.provider).toBe('wechat');
    expect(report.checks.find((item) => item.id === 'game-json')?.status).toBe('ok');
    expect(report.checks.find((item) => item.id === 'adapter')?.status).toBe('ok');
    expect(report.checks.find((item) => item.id === 'adapter-order')?.status).toBe('ok');
    expect(report.checks.find((item) => item.id === 'unsafe-eval')?.status).toBe('ok');
  });

  it('reports PixiJS loaded before the adapter as an error', async () => {
    const project = await minigameProject('wechat');
    await writeFile(join(project, 'game.js'), 'import "pixi.js"\nrequire("./weapp-adapter")\n');
    const report = await doctorGame(project);
    expect(report.checks.find((item) => item.id === 'adapter-order')).toMatchObject({
      status: 'error',
    });
  });

  it('detects Douyin and missing game.json', async () => {
    const project = await minigameProject('douyin');
    await rm(join(project, 'game.json'));
    const report = await doctorGame(project);
    expect(report.provider).toBe('douyin');
    expect(report.checks.find((item) => item.id === 'game-json')?.status).toBe('error');
  });

  it('does not treat a normal mini program as a PixiJS game', async () => {
    const project = await makeProject();
    await writeFile(
      join(project, 'project.config.json'),
      JSON.stringify({ appid: 'wx123', compileType: 'miniprogram' }),
    );
    await writeFile(join(project, 'app.json'), '{"pages":["pages/index/index"]}\n');
    await writeFile(join(project, 'app.wxss'), 'page {}\n');
    await writeFile(join(project, 'package.json'), JSON.stringify({ dependencies: { 'pixi.js': '^8' } }));
    const report = await doctorGame(project);
    expect(report.provider).toBe('unknown');
    expect(report.checks.find((item) => item.id === 'project-kind')?.status).toBe('warn');
  });
});
