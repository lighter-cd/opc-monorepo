import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { detectProjectProfile } from '../src/core/profile/detect.js';
import { createCEngineProject } from './helpers/c-engine.js';

const roots: string[] = [];

async function makeProject(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'opc-profile-test-'));
  roots.push(root);
  return root;
}

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

describe('project profile detection', () => {
  it('detects web + h5 + ThinkPHP', async () => {
    const project = await makeProject();
    await writeFile(
      join(project, 'composer.json'),
      JSON.stringify({ require: { 'phpunit/phpunit': '^10.5', 'thinkphp/framework': '^8.0' } }),
    );
    await writeFile(join(project, 'package.json'), JSON.stringify({ devDependencies: { vite: '^5' } }));
    await writeFile(join(project, 'docker-compose.yml'), 'services: {}\n');
    await mkdir(join(project, 'app', 'controller'), { recursive: true });
    await mkdir(join(project, 'views'), { recursive: true });
    await mkdir(join(project, 'unit_tests'), { recursive: true });

    const report = await detectProjectProfile(project);
    expect(report.profile).toBe('web-h5-php');
    expect(report.detected).toMatchObject({
      php: true,
      composer: true,
      dockerCompose: true,
      frontend: true,
      framework: 'thinkphp',
      serverRenderedPages: true,
      api: true,
      unitTests: true,
    });
    expect(report.recommended.capabilities).toEqual(
      expect.arrayContaining(['hard-constraints', 'lnmp-docker', 'thinkphp-8', 'playwright-e2e']),
    );
    expect(report.recommended.optionalCapabilities).toContain('cronbackup-docker');
  });

  it('detects a PHP backend without a frontend and omits Playwright', async () => {
    const project = await makeProject();
    await writeFile(
      join(project, 'composer.json'),
      JSON.stringify({ require: { 'slim/slim': '^4.0' } }),
    );
    await mkdir(join(project, 'config'), { recursive: true });
    await writeFile(join(project, 'config', 'routes.php'), '<?php\n');

    const report = await detectProjectProfile(project);
    expect(report.profile).toBe('php-backend');
    expect(report.detected.frontend).toBe(false);
    expect(report.recommended.capabilities).toContain('slimframework-4');
    expect(report.recommended.capabilities).not.toContain('playwright-e2e');
  });

  it('applies .opc/capabilities.json include/exclude and locale overrides', async () => {
    const project = await makeProject();
    await writeFile(join(project, 'composer.json'), '{}');
    await mkdir(join(project, '.opc'), { recursive: true });
    await writeFile(
      join(project, '.opc', 'capabilities.json'),
      JSON.stringify({
        profile: 'php-backend',
        include: ['cronbackup-docker'],
        exclude: ['lnmp-docker'],
        locale: 'en',
      }),
    );

    const report = await detectProjectProfile(project);
    expect(report.overrides).toMatchObject({ profile: 'php-backend', locale: 'en' });
    expect(report.recommended.capabilities).toContain('cronbackup-docker');
    expect(report.recommended.capabilities).not.toContain('lnmp-docker');
  });


  it('detects a WeChat mini program and recommends only mini program skills', async () => {
    const project = await makeProject();
    await writeFile(
      join(project, 'project.config.json'),
      JSON.stringify({
        appid: 'wx1234567890',
        compileType: 'miniprogram',
        miniprogramRoot: 'miniprogram/',
      }),
    );
    await mkdir(join(project, 'miniprogram'), { recursive: true });
    await writeFile(join(project, 'miniprogram', 'app.json'), '{"pages":["pages/index/index"]}\n');
    await writeFile(join(project, 'miniprogram', 'app.wxss'), 'page {}\n');
    await writeFile(
      join(project, 'package.json'),
      JSON.stringify({ dependencies: { '@vant/weapp': '^1.11.0', 'mobx-miniprogram': '^6.12.3' } }),
    );

    const report = await detectProjectProfile(project);
    expect(report.profile).toBe('wechat-miniprogram');
    expect(report.detected.wechatMiniprogram).toBe(true);
    expect(report.recommended.capabilities).toEqual(['hard-constraints', 'wx-native-builder']);
    expect(report.recommended.capabilities).not.toContain('lnmp-docker');
  });

  it('detects a PixiJS H5 game and recommends the PixiJS profile', async () => {
    const project = await makeProject();
    await writeFile(
      join(project, 'package.json'),
      JSON.stringify({ dependencies: { 'pixi.js': '^8.23.0' }, devDependencies: { vite: '^8' } }),
    );
    await writeFile(join(project, 'vite.config.ts'), 'export default {}\n');
    await mkdir(join(project, 'src'), { recursive: true });
    await writeFile(join(project, 'src', 'main.ts'), 'import "pixi.js";\n');

    const report = await detectProjectProfile(project);
    expect(report.profile).toBe('pixijs-h5');
    expect(report.detected.pixijsH5).toBe(true);
    expect(report.detected.pixijsVersion).toBe('^8.23.0');
    expect(report.recommended.capabilities).toEqual(['pixijs', 'pixijs-game']);
    expect(report.recommended.optionalCapabilities).toContain('playwright-e2e');
  });

  it('detects a PixiJS WeChat mini game and recommends the WeChat profile', async () => {
    const project = await makeProject();
    await writeFile(
      join(project, 'project.config.json'),
      JSON.stringify({ appid: 'wx1234567890', compileType: 'game', miniprogramRoot: '' }),
    );
    await writeFile(join(project, 'game.json'), '{"deviceOrientation":"portrait"}\n');
    await writeFile(join(project, 'game.js'), '// entry\n');
    await writeFile(join(project, 'weapp-adapter.js'), '// adapter\n');
    await writeFile(
      join(project, 'package.json'),
      JSON.stringify({ dependencies: { 'pixi.js': '^8.23.0' } }),
    );

    const report = await detectProjectProfile(project);
    expect(report.profile).toBe('pixijs-wechat');
    expect(report.detected.wechatMinigame).toBe(true);
    expect(report.detected.minigameProvider).toBe('wechat');
    expect(report.recommended.capabilities).toEqual([
      'pixijs',
      'pixijs-game',
      'pixijs-minigame-adapter',
      'pixijs-wechat-minigame',
    ]);
  });

  it('detects a PixiJS Douyin mini game and recommends the Douyin profile', async () => {
    const project = await makeProject();
    await writeFile(
      join(project, 'project.config.json'),
      JSON.stringify({ appid: 'tt1234567890', compileType: 'game' }),
    );
    await writeFile(join(project, 'game.json'), '{"deviceOrientation":"portrait"}\n');
    await writeFile(join(project, 'game.js'), '// entry\n');
    await writeFile(join(project, 'tt-adapter.js'), '// adapter\n');
    await writeFile(
      join(project, 'package.json'),
      JSON.stringify({ dependencies: { 'pixi.js': '^8.23.0' } }),
    );

    const report = await detectProjectProfile(project);
    expect(report.profile).toBe('pixijs-douyin');
    expect(report.detected.minigameProvider).toBe('douyin');
    expect(report.recommended.capabilities).toEqual(
      expect.arrayContaining([
        'pixijs',
        'pixijs-game',
        'pixijs-minigame-adapter',
        'pixijs-douyin-minigame',
      ]),
    );
  });

  it('detects a Unity project and recommends the Unity skills', async () => {
    const project = await makeProject();
    await mkdir(join(project, 'ProjectSettings'), { recursive: true });
    await mkdir(join(project, 'Assets'), { recursive: true });
    await mkdir(join(project, 'Packages'), { recursive: true });
    await writeFile(
      join(project, 'ProjectSettings', 'ProjectVersion.txt'),
      'm_EditorVersion: 6000.3.0f1\n',
    );
    await writeFile(join(project, 'Packages', 'manifest.json'), '{"dependencies":{}}\n');
    await writeFile(join(project, 'Assets', 'Game.cs'), 'public class Game {}\n');

    const report = await detectProjectProfile(project);
    expect(report.profile).toBe('unity3d');
    expect(report.detected.unity3d).toBe(true);
    expect(report.detected.unityVersion).toBe('6000.3.0f1');
    expect(report.recommended.capabilities).toEqual(
      expect.arrayContaining([
        'unity3d',
        'unity-csharp-scripting',
        'unity-build-pipeline',
        'unity-build-size',
      ]),
    );
  });

  it('detects a Node/TypeScript web agent and recommends the agent skills', async () => {
    const project = await makeProject();
    await writeFile(
      join(project, 'package.json'),
      JSON.stringify({
        dependencies: {
          next: '^16.0.0',
          react: '^19.0.0',
          '@anthropic-ai/claude-agent-sdk': '^0.3.300',
          '@modelcontextprotocol/server': '^2.0.0',
        },
        devDependencies: { typescript: '^5.9.0' },
      }),
    );
    await writeFile(
      join(project, 'tsconfig.json'),
      JSON.stringify({ compilerOptions: { strict: true, module: 'NodeNext' } }),
    );
    await mkdir(join(project, 'src'), { recursive: true });
    await writeFile(join(project, 'src', 'server.ts'), 'export const app = {};\n');

    const report = await detectProjectProfile(project);
    expect(report.profile).toBe('node-ts-agent-web');
    expect(report.detected).toMatchObject({
      node: true,
      typescript: true,
      nodeAgent: true,
      mcpSdk: 'v2',
      webFramework: 'next',
      rag: false,
    });
    expect(report.detected.agentSdk).toEqual(
      expect.arrayContaining(['@anthropic-ai/claude-agent-sdk', '@modelcontextprotocol/server']),
    );
    expect(report.recommended.capabilities).toEqual(
      expect.arrayContaining([
        'typescript-node',
        'agent-web-app',
        'claude-agent-sdk',
        'mcp-builder',
        'agent-security',
        'llm-gateway',
        'hard-constraints',
        'backend-apitest',
        'playwright-e2e',
      ]),
    );
    expect(report.recommended.optionalCapabilities).toContain('rag-pipeline');
  });

  it('detects a Node agent backend with RAG and MCP v1', async () => {
    const project = await makeProject();
    await writeFile(
      join(project, 'package.json'),
      JSON.stringify({
        dependencies: {
          fastify: '^5.0.0',
          openai: '^6.0.0',
          '@modelcontextprotocol/sdk': '^1.20.0',
          pgvector: '^0.2.0',
        },
        devDependencies: { typescript: '^5.9.0' },
      }),
    );
    await writeFile(join(project, 'tsconfig.json'), '{"compilerOptions":{"strict":true}}\n');
    await mkdir(join(project, 'src'), { recursive: true });
    await writeFile(join(project, 'src', 'server.ts'), 'export const app = {};\n');

    const report = await detectProjectProfile(project);
    expect(report.profile).toBe('node-ts-agent-web');
    expect(report.detected.mcpSdk).toBe('v1');
    expect(report.detected.nodeBackend).toBe('fastify');
    expect(report.detected.rag).toBe(true);
    expect(report.recommended.capabilities).toContain('rag-pipeline');
    expect(report.recommended.optionalCapabilities).not.toContain('rag-pipeline');
  });

  it('keeps a PHP app with a JS frontend on the PHP profile without an agent runtime', async () => {
    const project = await makeProject();
    await writeFile(join(project, 'composer.json'), JSON.stringify({ require: { 'slim/slim': '^4.0' } }));
    await writeFile(
      join(project, 'package.json'),
      JSON.stringify({ dependencies: { react: '^19.0.0', vite: '^8.0.0' } }),
    );
    await mkdir(join(project, 'src'), { recursive: true });
    await writeFile(join(project, 'src', 'server.ts'), 'export const app = {};\n');

    const report = await detectProjectProfile(project);
    expect(report.profile).toBe('web-h5-php');
    expect(report.detected.nodeAgent).toBe(false);
  });

  it('detects a C/SDL3 graphics engine and recommends the C skills', async () => {
    const project = await createCEngineProject();
    roots.push(project);

    const report = await detectProjectProfile(project);
    expect(report.profile).toBe('c-graphics-engine');
    expect(report.detected).toMatchObject({
      c: true,
      cmake: true,
      cStandard: '11',
      sdl3: true,
      cGraphicsEngine: true,
      docker: true,
      shaders: true,
    });
    expect(report.recommended.capabilities).toEqual(
      expect.arrayContaining([
        'c-sdl3-engine',
        'c-sdl3-docker',
        'c-sdl3-gpu',
        'c-shader-pipeline',
        'c-engine-testing',
        'cmake',
        'static-analysis',
        'sanitizers',
        'valgrind',
        'custom-allocators',
        'memory-safe-c-cpp',
        'gdb',
      ]),
    );
  });

  it('does not classify a plain C CLI as a graphics engine', async () => {
    const project = await makeProject();
    await writeFile(
      join(project, 'CMakeLists.txt'),
      'cmake_minimum_required(VERSION 3.24)\nproject(tool LANGUAGES C)\n',
    );
    await mkdir(join(project, 'src'), { recursive: true });
    await writeFile(join(project, 'src', 'main.c'), 'int main(void) { return 0; }\n');

    const report = await detectProjectProfile(project);
    expect(report.profile).not.toBe('c-graphics-engine');
    expect(report.detected.cGraphicsEngine).toBe(false);
  });
  it('returns unknown for non-PHP projects', async () => {
    const project = await makeProject();
    await writeFile(join(project, 'package.json'), JSON.stringify({ dependencies: { react: '^18' } }));
    const report = await detectProjectProfile(project);
    expect(report.profile).toBeNull();
    expect(report.confidence).toBeLessThan(0.5);
  });
});
