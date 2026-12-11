#!/usr/bin/env node
/** 生成能力包 manifest v2：写入 ref / commit / 入口 sha256 与 skill 目录哈希。 */
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
const version = process.env.OPC_RELEASE_VERSION || pkg.version;

function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function sha256Directory(root) {
  const base = realpathSync(root);
  const entries = [];
  const walk = (dir, prefix) => {
    for (const name of readdirSync(dir).sort()) {
      const full = join(dir, name);
      const relativePath = prefix ? `${prefix}/${name}` : name;
      const info = statSync(full);
      if (info.isSymbolicLink()) {
        const target = realpathSync(full);
        const rel = relative(base, target);
        if (rel !== '' && (rel.startsWith('..') || isAbsolute(rel))) {
          throw new Error(`skill 目录包含指向目录外的符号链接：${full}`);
        }
        const targetInfo = statSync(target);
        if (targetInfo.isDirectory()) {
          walk(target, relativePath);
        } else if (targetInfo.isFile()) {
          entries.push({ path: relativePath, hash: sha256File(target) });
        }
        continue;
      }
      if (info.isDirectory()) {
        walk(full, relativePath);
      } else if (info.isFile()) {
        entries.push({ path: relativePath, hash: sha256File(full) });
      }
    }
  };
  walk(base, '');
  entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const text = entries.map((entry) => `${entry.path}\0${entry.hash}\n`).join('');
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

const targets = [
  'claude-code',
  'codex',
  'opencode',
  'deepseek-harness',
  'codebuddy',
];

const skillIds = [
  'hard-constraints',
  'lnmp-docker',
  'lnmp-unittest',
  'thinkphp-8',
  'slimframework-4',
  'backend-apitest',
  'backend-pagetest',
  'playwright-e2e',
  'cronbackup-docker',
  'wx-native-builder',
  'pixijs-game',
  'pixijs-minigame-adapter',
  'pixijs-wechat-minigame',
  'pixijs-douyin-minigame',
  'unity3d',
  'typescript-node',
  'agent-web-app',
  'claude-agent-sdk',
  'agent-security',
  'llm-gateway',
  'rag-pipeline',
  'c-sdl3-engine',
  'c-sdl3-docker',
  'c-sdl3-gpu',
  'c-shader-pipeline',
  'c-engine-testing',
];

const cSkillIds = [
  'cmake',
  'static-analysis',
  'sanitizers',
  'valgrind',
  'custom-allocators',
  'memory-safe-c-cpp',
  'gdb',
];

const unitySkillIds = [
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

const capabilities = [
  {
    id: 'project-scan',
    kind: 'cli',
    version,
    entry: 'dist/cli/project-scan.js',
    targets: ['cli'],
  },
  {
    id: 'project-profile',
    kind: 'cli',
    version,
    entry: 'dist/cli/project-profile.js',
    targets: ['cli'],
  },
  {
    id: 'game-doctor',
    kind: 'cli',
    version,
    entry: 'dist/cli/game-doctor.js',
    targets: ['cli'],
  },
  {
    id: 'game-deploy',
    kind: 'cli',
    version,
    entry: 'dist/cli/game-deploy.js',
    targets: ['cli'],
  },
  {
    id: 'agent-doctor',
    kind: 'cli',
    version,
    entry: 'dist/cli/agent-doctor.js',
    targets: ['cli'],
  },
  {
    id: 'c-engine-doctor',
    kind: 'cli',
    version,
    entry: 'dist/cli/c-engine-doctor.js',
    targets: ['cli'],
  },
  {
    id: 'c-engine-build',
    kind: 'cli',
    version,
    entry: 'dist/cli/c-engine-build.js',
    targets: ['cli'],
  },
  {
    id: 'opc-projects',
    kind: 'mcp',
    version,
    entry: 'dist/mcp/server.js',
    targets,
    tools: [
      'scan_projects',
      'capability_status',
      'detect_project_profile',
      'game_doctor',
      'agent_doctor',
      'c_engine_doctor',
    ],
  },
  {
    id: 'project-discovery',
    kind: 'skill',
    version,
    path: 'skills/project-discovery',
    targets,
  },
  {
    id: 'pixijs',
    kind: 'skill',
    version,
    path: 'skills/pixijs',
    targets,
  },
  {
    id: 'mcp-builder',
    kind: 'skill',
    version,
    path: 'skills/mcp-builder',
    targets,
  },
  ...cSkillIds.map((id) => ({
    id,
    kind: 'skill',
    version,
    path: `skills/c/${id}`,
    targets,
  })),
  ...unitySkillIds.map((id) => ({
    id,
    kind: 'skill',
    version,
    path: `skills/unity/${id}`,
    targets,
  })),
  ...skillIds.map((id) => ({
    id,
    kind: 'skill',
    version,
    path: `skills/zh-cn/${id}`,
    locales: {
      en: { path: `skills/en/${id}` },
    },
    targets,
  })),
];

const profiles = {
  'web-h5-php': {
    title: 'Web/H5 + PHP backend',
    description:
      'Web/H5 frontend plus a PHP backend. Includes LNMP Docker, PHPUnit, API/page tests, Playwright and framework guidance.',
    capabilities: [
      'hard-constraints',
      'lnmp-docker',
      'lnmp-unittest',
      'backend-apitest',
      'backend-pagetest',
      'playwright-e2e',
    ],
    frameworkCapabilities: {
      thinkphp: ['thinkphp-8'],
      slim: ['slimframework-4'],
    },
    optionalCapabilities: ['cronbackup-docker'],
  },
  'pixijs-h5': {
    title: 'PixiJS H5 game',
    description:
      'PixiJS v8 browser game with Vite/TypeScript, game engineering conventions and optional Playwright smoke tests.',
    capabilities: ['pixijs', 'pixijs-game'],
    optionalCapabilities: ['playwright-e2e'],
  },
  'pixijs-wechat': {
    title: 'PixiJS WeChat mini game',
    description:
      'PixiJS v8 WeChat mini game with weapp-adapter, wx APIs, bundle/subpackage guidance and miniprogram-ci workflow.',
    capabilities: ['pixijs', 'pixijs-game', 'pixijs-minigame-adapter', 'pixijs-wechat-minigame'],
  },
  'pixijs-douyin': {
    title: 'PixiJS Douyin mini game',
    description:
      'PixiJS v8 Douyin mini game with tt-adapter, tt APIs, bundle/subpackage guidance and tt-minigame-ide-cli workflow.',
    capabilities: ['pixijs', 'pixijs-game', 'pixijs-minigame-adapter', 'pixijs-douyin-minigame'],
  },
  'unity3d': {
    title: 'Unity 3D game',
    description:
      'Unity 6.3 LTS project with C# scripting, input, physics, animation, ScriptableObjects, tilemaps, NavMesh, build pipeline and bundle-size skills.',
    capabilities: ['unity3d', ...unitySkillIds],
  },
  'node-ts-agent-web': {
    title: 'Node.js + TypeScript Web agent',
    description:
      'Node.js/TypeScript web agent application with Claude Agent SDK, server/device tool dispatch, MCP hosting, BYOK gateway, RAG, sandboxing, approvals and audit.',
    capabilities: [
      'typescript-node',
      'agent-web-app',
      'claude-agent-sdk',
      'mcp-builder',
      'agent-security',
      'llm-gateway',
      'hard-constraints',
      'backend-apitest',
    ],
    optionalCapabilities: ['playwright-e2e', 'rag-pipeline'],
  },
  'c-graphics-engine': {
    title: 'C + SDL3 graphics engine',
    description:
      'Pure C99/C11 SDL3 graphics engine with Dockerized development/release, SDL_GPU, offline shader compilation, ASan/UBSan, Valgrind, clang-tidy/cppcheck, CMake and headless CTest.',
    capabilities: [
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
    ],
  },
  'wechat-miniprogram': {
    title: 'WeChat Mini Program',
    description:
      'Native WeChat mini program with TypeScript, Vant Weapp, mobx-miniprogram and Jest component tests.',
    capabilities: ['hard-constraints', 'wx-native-builder'],
  },
  'php-backend': {
    title: 'PHP backend',
    description:
      'PHP backend without a separate H5 frontend. Includes LNMP Docker, PHPUnit, API/page tests and framework guidance.',
    capabilities: [
      'hard-constraints',
      'lnmp-docker',
      'lnmp-unittest',
      'backend-apitest',
      'backend-pagetest',
    ],
    frameworkCapabilities: {
      thinkphp: ['thinkphp-8'],
      slim: ['slimframework-4'],
    },
    optionalCapabilities: ['cronbackup-docker'],
  },
};

for (const capability of capabilities) {
  if (capability.entry) {
    capability.sha256 = sha256File(join(ROOT, capability.entry));
  } else if (capability.path) {
    capability.sha256 = sha256Directory(join(ROOT, capability.path));
  }
  if (capability.locales) {
    for (const locale of Object.values(capability.locales)) {
      if (locale.path) locale.sha256 = sha256Directory(join(ROOT, locale.path));
    }
  }
}

const manifest = {
  schemaVersion: 2,
  pack: {
    id: 'opc-capabilities',
    version,
    ref: process.env.OPC_RELEASE_REF || 'dev',
    commit: process.env.OPC_MANIFEST_COMMIT || 'dev',
    minNode: '24',
  },
  profiles,
  capabilities,
};

writeFileSync(join(ROOT, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(
  `manifest updated: pack=${manifest.pack.id} version=${version} ref=${manifest.pack.ref} commit=${manifest.pack.commit}`,
);
