import { readFile, readdir, stat } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';

export type PhpFramework = 'thinkphp' | 'slim' | 'laravel' | 'unknown';

export interface ProjectProfileOverrides {
  profile?: string;
  include: string[];
  exclude: string[];
  locale?: string;
}

export interface ProjectProfileReport {
  project: string;
  profile: string | null;
  confidence: number;
  detected: {
    php: boolean;
    composer: boolean;
    dockerCompose: boolean;
    frontend: boolean;
    framework: PhpFramework | null;
    serverRenderedPages: boolean;
    api: boolean;
    unitTests: boolean;
    e2e: boolean;
    wechatMiniprogram: boolean;
    pixijsH5: boolean;
    pixijsVersion: string | null;
    wechatMinigame: boolean;
    minigameProvider: 'wechat' | 'douyin' | 'unknown' | null;
    unity3d: boolean;
    unityVersion: string | null;
    node: boolean;
    typescript: boolean;
    nodeAgent: boolean;
    agentSdk: string[];
    mcpSdk: 'v1' | 'v2' | 'other' | null;
    nodeBackend: string | null;
    webFramework: string | null;
    rag: boolean;
    c: boolean;
    cmake: boolean;
    cStandard: string | null;
    sdl3: boolean;
    sdlGpu: boolean;
    cGraphicsEngine: boolean;
    docker: boolean;
    shaders: boolean;
  };
  recommended: {
    profile: string;
    capabilities: string[];
    optionalCapabilities: string[];
  };
  overrides: ProjectProfileOverrides | null;
  reasons: string[];
}

const PROFILE_WEB_H5_PHP = 'web-h5-php';
const PROFILE_PHP_BACKEND = 'php-backend';
const PROFILE_WECHAT_MINIPROGRAM = 'wechat-miniprogram';
const PROFILE_PIXIJS_H5 = 'pixijs-h5';
const PROFILE_PIXIJS_WECHAT = 'pixijs-wechat';
const PROFILE_PIXIJS_DOUYIN = 'pixijs-douyin';
const PROFILE_UNITY3D = 'unity3d';
const PROFILE_NODE_TS_AGENT_WEB = 'node-ts-agent-web';
const PROFILE_C_GRAPHICS_ENGINE = 'c-graphics-engine';
const C_ENGINE_CAPABILITIES = [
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
];
const UNITY_SKILLS = [
  'unity3d',
  'unity-csharp-scripting',
  'unity-input-system',
  'unity-physics',
  'unity-animation',
  'unity-scriptableobjects',
  'unity-tilemap-2d',
  'unity-navmesh',
  'unity-build-pipeline',
  'unity-build-size',
];

const NODE_AGENT_CAPABILITIES = [
  'typescript-node',
  'agent-web-app',
  'claude-agent-sdk',
  'mcp-builder',
  'agent-security',
  'llm-gateway',
  'hard-constraints',
  'backend-apitest',
];

const AGENT_DEPENDENCIES = [
  '@anthropic-ai/claude-agent-sdk',
  '@anthropic-ai/sdk',
  'openai',
  'ai',
  'langchain',
  '@langchain/core',
  'mastra',
  '@mastra/core',
  'llamaindex',
  '@modelcontextprotocol/sdk',
  '@modelcontextprotocol/server',
  '@modelcontextprotocol/client',
  '@ai-sdk/openai',
  '@ai-sdk/anthropic',
];

const NODE_BACKEND_DEPENDENCIES: Record<string, string> = {
  express: 'express',
  fastify: 'fastify',
  '@nestjs/core': 'nestjs',
  hono: 'hono',
  koa: 'koa',
  '@hapi/hapi': 'hapi',
  restify: 'restify',
  polka: 'polka',
  elysia: 'elysia',
};

const WEB_FRAMEWORK_DEPENDENCIES: Record<string, string> = {
  next: 'next',
  nuxt: 'nuxt',
  astro: 'astro',
  '@remix-run/react': 'remix',
  '@sveltejs/kit': 'sveltekit',
  svelte: 'svelte',
  react: 'react',
  'react-dom': 'react',
  vue: 'vue',
  '@angular/core': 'angular',
  'solid-js': 'solid',
  vite: 'vite',
};

const RAG_DEPENDENCIES = [
  'pgvector',
  'chromadb',
  '@qdrant/js-client-rest',
  'weaviate-client',
  '@pinecone-database/pinecone',
  'llamaindex',
  '@langchain/core',
  'langchain',
];

const BASE_CAPABILITIES = [
  'hard-constraints',
  'lnmp-docker',
  'lnmp-unittest',
  'backend-apitest',
];

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

async function readJson(path: string): Promise<Record<string, unknown> | null> {
  try {
    const value = JSON.parse(await readFile(path, 'utf8')) as unknown;
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function dependencyNames(manifest: Record<string, unknown> | null): Set<string> {
  const names = new Set<string>();
  if (!manifest) return names;
  for (const key of ['dependencies', 'devDependencies', 'require', 'require-dev']) {
    const value = manifest[key];
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    for (const name of Object.keys(value as Record<string, unknown>)) names.add(name);
  }
  return names;
}

async function detectFrontend(project: string, packageJson: Record<string, unknown> | null): Promise<boolean> {
  const deps = dependencyNames(packageJson);
  const frameworkDeps = [
    'vite',
    'webpack',
    'next',
    'nuxt',
    'react',
    'react-dom',
    'vue',
    '@angular/core',
    'svelte',
    '@sveltejs/kit',
  ];
  if (frameworkDeps.some((name) => deps.has(name))) return true;
  for (const file of [
    'vite.config.ts',
    'vite.config.js',
    'webpack.config.js',
    'next.config.js',
    'next.config.mjs',
    'nuxt.config.ts',
    'nuxt.config.js',
  ]) {
    if (await exists(join(project, file))) return true;
  }
  for (const dir of ['frontend', 'web', 'h5', 'client']) {
    if (await isDirectory(join(project, dir))) return true;
  }
  return false;
}

async function detectFramework(project: string, composer: Record<string, unknown> | null): Promise<PhpFramework | null> {
  const deps = dependencyNames(composer);
  if (deps.has('thinkphp/framework')) return 'thinkphp';
  if (deps.has('slim/slim')) return 'slim';
  if (deps.has('laravel/framework')) return 'laravel';
  if (await exists(join(project, 'think'))) return 'thinkphp';
  if (await exists(join(project, 'config', 'routes.php'))) return 'slim';
  if (await exists(join(project, 'artisan'))) return 'laravel';
  return null;
}

async function detectPages(project: string): Promise<boolean> {
  for (const dir of ['views', 'templates', 'app/view', 'resources/views', 'src/View']) {
    if (await isDirectory(join(project, dir))) return true;
  }
  return false;
}

async function detectApi(project: string): Promise<boolean> {
  for (const path of [
    'routes',
    'app/controller',
    'app/controllers',
    'src/Controller',
    'config/routes.php',
    'public/index.php',
  ]) {
    if (await exists(join(project, path))) return true;
  }
  return false;
}

async function detectUnitTests(project: string, composer: Record<string, unknown> | null): Promise<boolean> {
  if (await exists(join(project, 'unit_tests'))) return true;
  if (await exists(join(project, 'phpunit.xml'))) return true;
  return dependencyNames(composer).has('phpunit/phpunit');
}

async function detectE2e(project: string, packageJson: Record<string, unknown> | null): Promise<boolean> {
  if (await exists(join(project, 'browser-tests'))) return true;
  if (dependencyNames(packageJson).has('@playwright/test')) return true;
  for (const file of ['playwright.config.ts', 'playwright.config.js']) {
    if (await exists(join(project, file))) return true;
  }
  return false;
}

async function detectPixiH5(
  project: string,
  packageJson: Record<string, unknown> | null,
): Promise<{ detected: boolean; hasPixi: boolean; version: string | null; reason?: string }> {
  const deps = dependencyNames(packageJson);
  const pixiVersion =
    typeof packageJson?.['dependencies'] === 'object' &&
    packageJson?.['dependencies'] !== null &&
    typeof (packageJson['dependencies'] as Record<string, unknown>)['pixi.js'] === 'string'
      ? String((packageJson['dependencies'] as Record<string, unknown>)['pixi.js'])
      : typeof packageJson?.['devDependencies'] === 'object' &&
          packageJson?.['devDependencies'] !== null &&
          typeof (packageJson['devDependencies'] as Record<string, unknown>)['pixi.js'] === 'string'
        ? String((packageJson['devDependencies'] as Record<string, unknown>)['pixi.js'])
        : null;
  const hasPixi = deps.has('pixi.js') || [...deps].some((name) => name.startsWith('@pixi/'));
  if (!hasPixi) return { detected: false, hasPixi: false, version: pixiVersion };
  const gameConfig = await readJson(join(project, 'project.config.json'));
  const compileType = typeof gameConfig?.['compileType'] === 'string' ? gameConfig['compileType'] : undefined;
  if (
    compileType === 'game' ||
    compileType === 'miniprogram' ||
    (await exists(join(project, 'game.json')))
  ) {
    return { detected: false, hasPixi: true, version: pixiVersion };
  }
  return {
    detected: true,
    hasPixi: true,
    version: pixiVersion,
    reason: `检测到 PixiJS H5 游戏（pixi.js ${pixiVersion ?? '版本未知'}）`,
  };
}

async function detectUnity(project: string): Promise<{ detected: boolean; version: string | null; reason?: string }> {
  const versionFile = join(project, 'ProjectSettings', 'ProjectVersion.txt');
  try {
    const text = await readFile(versionFile, 'utf8');
    const match = /m_EditorVersion:\s*([^\s]+)/.exec(text);
    return {
      detected: true,
      version: match?.[1] ?? null,
      reason: `检测到 Unity ProjectVersion.txt${match?.[1] ? `（${match[1]}）` : ''}`,
    };
  } catch {
    /* fallback */
  }
  const hasAssets = await isDirectory(join(project, 'Assets'));
  const hasManifest = await exists(join(project, 'Packages', 'manifest.json'));
  if (hasAssets && hasManifest) {
    return { detected: true, version: null, reason: '检测到 Assets/ + Packages/manifest.json' };
  }
  return { detected: false, version: null };
}

interface NodeAgentDetection {
  detected: boolean;
  node: boolean;
  typescript: boolean;
  agentSdk: string[];
  mcpSdk: 'v1' | 'v2' | 'other' | null;
  nodeBackend: string | null;
  webFramework: string | null;
  rag: boolean;
  reason?: string;
}

async function detectNodeAgent(
  project: string,
  packageJson: Record<string, unknown> | null,
  composerExists: boolean,
): Promise<NodeAgentDetection> {
  const deps = dependencyNames(packageJson);
  const node = packageJson !== null;
  const typescript = (await exists(join(project, 'tsconfig.json'))) || deps.has('typescript');
  const agentSdk = AGENT_DEPENDENCIES.filter((name) => deps.has(name));
  const nodeBackend =
    Object.keys(NODE_BACKEND_DEPENDENCIES).find((name) => deps.has(name)) ?? null;
  const webFramework =
    Object.keys(WEB_FRAMEWORK_DEPENDENCIES).find((name) => deps.has(name)) ?? null;
  const rag = RAG_DEPENDENCIES.some((name) => deps.has(name));
  const mcpSdk =
    deps.has('@modelcontextprotocol/server') || deps.has('@modelcontextprotocol/client')
      ? 'v2'
      : deps.has('@modelcontextprotocol/sdk')
        ? 'v1'
        : agentSdk.some((name) => name.startsWith('@modelcontextprotocol/'))
          ? 'other'
          : null;
  const entryChecks = await Promise.all(
    ['src/server.ts', 'src/server.js', 'src/index.ts', 'src/index.js', 'src/app.ts'].map((file) =>
      exists(join(project, file)),
    ),
  );
  const hasServerEntry = entryChecks.some(Boolean);
  const hasApiDir =
    (await isDirectory(join(project, 'src', 'app', 'api'))) ||
    (await isDirectory(join(project, 'app', 'api'))) ||
    (await isDirectory(join(project, 'pages', 'api')));
  const strongAgent =
    agentSdk.includes('@anthropic-ai/claude-agent-sdk') ||
    agentSdk.some((name) => name.startsWith('@modelcontextprotocol/'));
  const backendSignal = nodeBackend !== null || hasServerEntry || hasApiDir;
  const webSignal = webFramework !== null;
  // A PHP app with a JS frontend stays a PHP profile unless it has a real agent/MCP runtime.
  const blockedByPhp = composerExists && !strongAgent;
  const detected =
    node && typescript && agentSdk.length > 0 && !blockedByPhp && (backendSignal || webSignal || strongAgent);
  if (!detected) {
    return {
      detected: false,
      node,
      typescript,
      agentSdk,
      mcpSdk,
      nodeBackend,
      webFramework,
      rag,
    };
  }
  const labels = agentSdk.slice(0, 3).join(', ');
  const shape = backendSignal ? 'Node 后端' : webSignal ? 'Web' : 'Agent 服务';
  return {
    detected: true,
    node,
    typescript,
    agentSdk,
    mcpSdk,
    nodeBackend,
    webFramework,
    rag,
    reason: `检测到 Node/TypeScript Agent 应用（${shape}；${labels}${agentSdk.length > 3 ? ' 等' : ''}）`,
  };
}

async function readTextFile(path: string, maxBytes = 512 * 1024): Promise<string | null> {
  try {
    const info = await stat(path);
    if (!info.isFile() || info.size > maxBytes) return null;
    return await readFile(path, 'utf8');
  } catch {
    return null;
  }
}

async function hasExtension(
  project: string,
  dirs: string[],
  extensions: string[],
  maxDepth = 2,
): Promise<boolean> {
  const walk = async (dir: string, depth: number): Promise<boolean> => {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (entry.isFile() && extensions.some((ext) => entry.name.endsWith(ext))) return true;
      if (entry.isDirectory() && depth < maxDepth && !entry.name.startsWith('.')) {
        if (entry.name === 'node_modules' || entry.name === 'build' || entry.name === 'dist') continue;
        if (await walk(join(dir, entry.name), depth + 1)) return true;
      }
    }
    return false;
  };
  for (const relative of dirs) {
    const dir = relative ? join(project, relative) : project;
    if (await walk(dir, 0)) return true;
  }
  return false;
}

interface CGraphicsEngineDetection {
  detected: boolean;
  c: boolean;
  cmake: boolean;
  cStandard: string | null;
  sdl3: boolean;
  sdlGpu: boolean;
  docker: boolean;
  shaders: boolean;
  reason?: string;
}

async function detectCGraphicsEngine(project: string): Promise<CGraphicsEngineDetection> {
  const cmakeText = await readTextFile(join(project, 'CMakeLists.txt'));
  const cmake = cmakeText !== null;
  const cLanguage = cmakeText
    ? /project\s*\([^)]*\bC\b[^)]*\)/s.test(cmakeText) ||
      /LANGUAGES\s+[^)]*\bC\b/s.test(cmakeText)
    : false;
  const cStandard = cmakeText
    ? (/CMAKE_C_STANDARD\s+([0-9]+)/.exec(cmakeText)?.[1] ?? null)
    : null;
  const c = await hasExtension(project, ['', 'src', 'source', 'apps'], ['.c'], 2);
  const sdl3 = Boolean(
    cmakeText &&
      /find_package\s*\(\s*SDL3|SDL3::SDL3|SDL3_shadercross|SDL_shadercross|pkg_check_modules\s*\([^)]*SDL3/i.test(
        cmakeText,
      ),
  );
  const shaders = await hasExtension(
    project,
    ['shaders', 'assets/shaders'],
    ['.hlsl', '.glsl', '.spv', '.msl', '.dxil'],
    2,
  );
  const sdlGpu = Boolean(
    sdl3 &&
      (shaders || (cmakeText && /SDL_GPU|SDL_CreateGPUDevice|SDL_GPUShaderFormat/i.test(cmakeText))),
  );
  const docker =
    (await exists(join(project, 'Dockerfile'))) ||
    (await exists(join(project, 'docker', 'Dockerfile'))) ||
    (await exists(join(project, 'Dockerfile.dev'))) ||
    (await exists(join(project, 'compose.yml'))) ||
    (await exists(join(project, 'docker-compose.yml')));
  const detected = cmake && cLanguage && c && (sdl3 || sdlGpu || shaders);
  if (!detected) {
    return { detected, c, cmake, cStandard, sdl3, sdlGpu, docker, shaders };
  }
  return {
    detected,
    c,
    cmake,
    cStandard,
    sdl3,
    sdlGpu,
    docker,
    shaders,
    reason: `检测到 C 图形引擎（CMake${cStandard ? ` C${cStandard}` : ''}${sdl3 ? '；SDL3' : ''}${shaders ? '；shaders' : ''}${docker ? '；Docker' : '；缺少 Docker'}）`,
  };
}

async function detectMinigameProvider(
  project: string,
  packageJson: Record<string, unknown> | null,
): Promise<{
  provider: 'wechat' | 'douyin' | 'unknown' | null;
  detected: boolean;
  reason?: string;
}> {
  const config = await readJson(join(project, 'project.config.json'));
  const compileType = typeof config?.['compileType'] === 'string' ? config['compileType'] : undefined;
  const hasGameConfig =
    compileType === 'game' ||
    (await exists(join(project, 'game.json'))) ||
    (await exists(join(project, 'game.js'))) ||
    (await exists(join(project, 'game.ts')));
  if (!hasGameConfig) return { provider: null, detected: false };
  const appid = typeof config?.['appid'] === 'string' ? config['appid'].trim().toLowerCase() : '';
  const deps = dependencyNames(packageJson);
  const douyinMarker =
    appid.startsWith('tt') ||
    deps.has('tt-minigame-ide-cli') ||
    deps.has('@ttmg/cli') ||
    [...deps].some((name) => name.startsWith('@douyin-minigame/')) ||
    (await exists(join(project, 'tt-adapter.js'))) ||
    (await exists(join(project, 'tt-adapter')));
  const wechatMarker =
    appid.startsWith('wx') ||
    deps.has('weapp-adapter') ||
    (await exists(join(project, 'weapp-adapter.js'))) ||
    (await exists(join(project, 'js', 'libs', 'weapp-adapter')));
  if (douyinMarker && !wechatMarker) {
    return { provider: 'douyin', detected: true, reason: '检测到抖音小游戏配置或 tt-adapter' };
  }
  if (wechatMarker) {
    return { provider: 'wechat', detected: true, reason: '检测到微信小游戏配置或 weapp-adapter' };
  }
  return { provider: 'unknown', detected: true, reason: '检测到小游戏 game.json/project.config.json，但平台无法确定' };
}

async function detectWeChatMiniProgram(
  project: string,
  packageJson: Record<string, unknown> | null,
): Promise<{ detected: boolean; reason?: string }> {
  const config = await readJson(join(project, 'project.config.json'));
  const compileType = typeof config?.['compileType'] === 'string' ? config['compileType'] : undefined;
  if (compileType === 'game') return { detected: false };
  const miniprogramRoot =
    typeof config?.['miniprogramRoot'] === 'string' ? config['miniprogramRoot'].replace(/\/+$/, '') : '';
  const root = miniprogramRoot ? join(project, miniprogramRoot) : join(project, 'miniprogram');
  const hasApp = (await exists(join(root, 'app.json'))) || (await exists(join(project, 'app.json')));
  const hasWxss = (await exists(join(root, 'app.wxss'))) || (await exists(join(project, 'app.wxss')));
  if (config && (compileType === 'miniprogram' || miniprogramRoot || hasApp)) {
    return { detected: true, reason: `检测到微信小程序 project.config.json${miniprogramRoot ? `（root=${miniprogramRoot}）` : ''}` };
  }
  const deps = dependencyNames(packageJson);
  if (deps.has('miniprogram-simulate') || deps.has('@vant/weapp') || deps.has('mobx-miniprogram')) {
    return { detected: true, reason: '检测到微信小程序依赖（Vant Weapp / mobx-miniprogram / miniprogram-simulate）' };
  }
  if (hasApp && hasWxss) return { detected: true, reason: '检测到 app.json + app.wxss' };
  return { detected: false };
}

async function readOverrides(project: string): Promise<ProjectProfileOverrides | null> {
  const raw = await readJson(join(project, '.opc', 'capabilities.json'));
  if (!raw) return null;
  const include = Array.isArray(raw['include'])
    ? raw['include'].filter((item): item is string => typeof item === 'string')
    : [];
  const exclude = Array.isArray(raw['exclude'])
    ? raw['exclude'].filter((item): item is string => typeof item === 'string')
    : [];
  return {
    ...(typeof raw['profile'] === 'string' ? { profile: raw['profile'] } : {}),
    ...(typeof raw['locale'] === 'string' ? { locale: raw['locale'] } : {}),
    include,
    exclude,
  };
}

export async function detectProjectProfile(projectInput: string): Promise<ProjectProfileReport> {
  const project = resolve(projectInput);
  if (!isAbsolute(projectInput)) {
    throw new Error('project 必须是绝对路径');
  }
  const composer = await readJson(join(project, 'composer.json'));
  const packageJson = await readJson(join(project, 'package.json'));
  const composerExists = await exists(join(project, 'composer.json'));
  const php = composerExists || (await exists(join(project, 'composer.lock')));
  const dockerCompose =
    (await exists(join(project, 'docker-compose.yml'))) ||
    (await exists(join(project, 'docker-compose.yaml'))) ||
    (await exists(join(project, 'compose.yml'))) ||
    (await exists(join(project, 'compose.yaml')));
  const frontend = await detectFrontend(project, packageJson);
  const framework = await detectFramework(project, composer);
  const serverRenderedPages = await detectPages(project);
  const api = await detectApi(project);
  const unitTests = await detectUnitTests(project, composer);
  const e2e = await detectE2e(project, packageJson);
  const wechat = await detectWeChatMiniProgram(project, packageJson);
  const pixi = await detectPixiH5(project, packageJson);
  const minigame = await detectMinigameProvider(project, packageJson);
  const unity = await detectUnity(project);
  const cEngine = await detectCGraphicsEngine(project);
  const nodeAgent = await detectNodeAgent(project, packageJson, composerExists);
  const overrides = await readOverrides(project);

  const reasons: string[] = [];
  if (composerExists) reasons.push('检测到 composer.json');
  if (dockerCompose) reasons.push('检测到 Docker Compose 文件');
  if (frontend) reasons.push('检测到前端框架或 frontend/web/h5 目录');
  if (framework) reasons.push(`检测到 PHP 框架：${framework}`);
  if (serverRenderedPages) reasons.push('检测到服务端模板/views 目录');
  if (api) reasons.push('检测到 API/控制器/路由入口');
  if (unitTests) reasons.push('检测到单元测试配置');
  if (e2e) reasons.push('检测到 Playwright/E2E 配置');
  if (wechat.detected && wechat.reason) reasons.push(wechat.reason);
  if (pixi.detected && pixi.reason) reasons.push(pixi.reason);
  if (minigame.detected && minigame.reason) reasons.push(minigame.reason);
  if (unity.detected && unity.reason) reasons.push(unity.reason);
  if (cEngine.detected && cEngine.reason) reasons.push(cEngine.reason);
  if (nodeAgent.detected && nodeAgent.reason) reasons.push(nodeAgent.reason);

  let detectedProfile: string | null = null;
  if (wechat.detected) detectedProfile = PROFILE_WECHAT_MINIPROGRAM;
  else if (minigame.detected && minigame.provider === 'wechat' && pixi.hasPixi)
    detectedProfile = PROFILE_PIXIJS_WECHAT;
  else if (minigame.detected && minigame.provider === 'douyin' && pixi.hasPixi)
    detectedProfile = PROFILE_PIXIJS_DOUYIN;
  else if (pixi.detected) detectedProfile = PROFILE_PIXIJS_H5;
  else if (unity.detected) detectedProfile = PROFILE_UNITY3D;
  else if (cEngine.detected) detectedProfile = PROFILE_C_GRAPHICS_ENGINE;
  else if (nodeAgent.detected) detectedProfile = PROFILE_NODE_TS_AGENT_WEB;
  else if (php) detectedProfile = frontend ? PROFILE_WEB_H5_PHP : PROFILE_PHP_BACKEND;

  const profile = overrides?.profile ?? detectedProfile;
  const capabilities =
    profile === PROFILE_WECHAT_MINIPROGRAM
      ? new Set(['hard-constraints', 'wx-native-builder'])
      : profile === PROFILE_PIXIJS_H5
        ? new Set(['pixijs', 'pixijs-game'])
        : profile === PROFILE_PIXIJS_WECHAT
          ? new Set(['pixijs', 'pixijs-game', 'pixijs-minigame-adapter', 'pixijs-wechat-minigame'])
          : profile === PROFILE_PIXIJS_DOUYIN
            ? new Set(['pixijs', 'pixijs-game', 'pixijs-minigame-adapter', 'pixijs-douyin-minigame'])
            : profile === PROFILE_UNITY3D
              ? new Set(UNITY_SKILLS)
              : profile === PROFILE_C_GRAPHICS_ENGINE
                ? new Set(C_ENGINE_CAPABILITIES)
                : profile === PROFILE_NODE_TS_AGENT_WEB
                  ? new Set([
                      ...NODE_AGENT_CAPABILITIES,
                      ...(frontend || e2e ? ['playwright-e2e'] : []),
                      ...(nodeAgent.rag ? ['rag-pipeline'] : []),
                    ])
                  : new Set(BASE_CAPABILITIES);
  if (profile === PROFILE_WEB_H5_PHP) capabilities.add('playwright-e2e');
  if (profile === PROFILE_WEB_H5_PHP || profile === PROFILE_PHP_BACKEND) {
    if (serverRenderedPages) capabilities.add('backend-pagetest');
    if (framework === 'thinkphp') capabilities.add('thinkphp-8');
    if (framework === 'slim') capabilities.add('slimframework-4');
  }
  for (const item of overrides?.include ?? []) capabilities.add(item);
  for (const item of overrides?.exclude ?? []) capabilities.delete(item);

  const confidence = wechat.detected
    ? 0.9
    : minigame.detected && minigame.provider === 'wechat' && pixi.hasPixi
      ? 0.9
      : minigame.detected && minigame.provider === 'douyin' && pixi.hasPixi
        ? 0.9
        : pixi.detected
          ? 0.85
          : unity.detected
            ? 0.95
            : cEngine.detected
              ? cEngine.docker && cEngine.sdl3
                ? 0.95
                : 0.88
              : nodeAgent.detected
                ? nodeAgent.webFramework && nodeAgent.nodeBackend
                  ? 0.92
                  : 0.85
                : php
                  ? Math.min(
                      0.95,
                      0.55 +
                        (composerExists ? 0.15 : 0) +
                        (dockerCompose ? 0.1 : 0) +
                        (api ? 0.1 : 0) +
                        (frontend ? 0.05 : 0),
                    )
                  : 0.2;

  const nodeAgentOptional = [
    ...(frontend || e2e ? [] : ['playwright-e2e']),
    ...(nodeAgent.rag ? [] : ['rag-pipeline']),
  ];

  return {
    project,
    profile: overrides?.profile ?? profile,
    confidence: Number(confidence.toFixed(2)),
    detected: {
      php,
      composer: composerExists,
      dockerCompose,
      frontend,
      framework,
      serverRenderedPages,
      api,
      unitTests,
      e2e,
      wechatMiniprogram: wechat.detected,
      pixijsH5: pixi.detected,
      pixijsVersion: pixi.version,
      wechatMinigame: minigame.detected && minigame.provider === 'wechat',
      minigameProvider: minigame.provider,
      unity3d: unity.detected,
      unityVersion: unity.version,
      node: nodeAgent.node,
      typescript: nodeAgent.typescript,
      nodeAgent: nodeAgent.detected,
      agentSdk: nodeAgent.agentSdk,
      mcpSdk: nodeAgent.mcpSdk,
      nodeBackend: nodeAgent.nodeBackend,
      webFramework: nodeAgent.webFramework,
      rag: nodeAgent.rag,
      c: cEngine.c,
      cmake: cEngine.cmake,
      cStandard: cEngine.cStandard,
      sdl3: cEngine.sdl3,
      sdlGpu: cEngine.sdlGpu,
      cGraphicsEngine: cEngine.detected,
      docker: cEngine.docker,
      shaders: cEngine.shaders,
    },
    recommended: {
      profile: profile ?? 'unknown',
      capabilities: [...capabilities].sort(),
      optionalCapabilities:
        profile === PROFILE_WECHAT_MINIPROGRAM
          ? []
          : profile === PROFILE_PIXIJS_H5
            ? ['playwright-e2e']
            : profile === PROFILE_PIXIJS_WECHAT
              ? []
              : profile === PROFILE_PIXIJS_DOUYIN
                ? []
                : profile === PROFILE_UNITY3D
                  ? []
                  : profile === PROFILE_C_GRAPHICS_ENGINE
                    ? []
                    : profile === PROFILE_NODE_TS_AGENT_WEB
                      ? nodeAgentOptional
                      : dockerCompose
                        ? ['cronbackup-docker']
                        : [],
    },
    overrides,
    reasons,
  };
}
