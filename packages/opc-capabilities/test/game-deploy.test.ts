import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { deployGame, planGameDeploy } from '../src/core/deploy/game-deploy.js';

const roots: string[] = [];

async function makeProject(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'opc-deploy-test-'));
  roots.push(root);
  return root;
}

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function minigame(provider: 'wechat' | 'douyin'): Promise<string> {
  const project = await makeProject();
  const appid = provider === 'wechat' ? 'wx123' : 'tt123';
  await writeFile(join(project, 'project.config.json'), JSON.stringify({ appid, compileType: 'game' }));
  await writeFile(join(project, 'game.json'), '{"deviceOrientation":"portrait"}\n');
  await writeFile(join(project, 'package.json'), JSON.stringify({ dependencies: { 'pixi.js': '^8.23.0' } }));
  await writeFile(join(project, provider === 'wechat' ? 'weapp-adapter.js' : 'tt-adapter.js'), '// adapter\n');
  await writeFile(
    join(project, 'game.js'),
    provider === 'wechat'
      ? 'require("./weapp-adapter")\nimport "pixi.js"\nimport "pixi.js/unsafe-eval"\n'
      : 'require("./tt-adapter")\nimport "pixi.js"\n',
  );
  return project;
}

describe('game deploy planning', () => {
  it('plans WeChat preview and defaults to dry-run', async () => {
    const project = await minigame('wechat');
    const result = await deployGame({ project, action: 'preview' });
    expect(result.dryRun).toBe(true);
    expect(result.plan.provider).toBe('wechat');
    expect(result.plan.command).toContain('miniprogram-ci');
    expect(result.plan.command).toContain('miniGame');
    expect(result.plan.qrcodeOutput).toContain('preview-qrcode.png');
  });

  it('plans Douyin upload with tmg', async () => {
    const project = await minigame('douyin');
    const plan = await planGameDeploy({
      project,
      action: 'upload',
      version: '1.2.3',
      desc: 'test release',
    });
    expect(plan.provider).toBe('douyin');
    expect(plan.command[0]).toBe('tmg');
    expect(plan.command).toContain('upload');
    expect(plan.command).toContain('1.2.3');
  });

  it('requires version for upload', async () => {
    const project = await minigame('wechat');
    await expect(planGameDeploy({ project, action: 'upload' })).rejects.toThrow(/version/);
  });

  it('rejects H5 projects', async () => {
    const project = await makeProject();
    await writeFile(join(project, 'package.json'), JSON.stringify({ dependencies: { 'pixi.js': '^8' } }));
    await writeFile(join(project, 'index.html'), '<div></div>\n');
    await expect(planGameDeploy({ project, action: 'preview' })).rejects.toThrow(/不是微信\/抖音小游戏/);
  });

  it('refuses to plan when game doctor has errors', async () => {
    const project = await minigame('wechat');
    await rm(join(project, 'game.json'));
    await expect(planGameDeploy({ project, action: 'preview' })).rejects.toThrow(/阻断项/);
  });
});
