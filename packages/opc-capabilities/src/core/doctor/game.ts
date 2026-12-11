import { readFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { detectProjectProfile } from '../profile/detect.js';

export type DoctorStatus = 'ok' | 'warn' | 'error' | 'info';

export interface DoctorCheck {
  id: string;
  status: DoctorStatus;
  message: string;
}

export interface GameDoctorReport {
  project: string;
  provider: 'wechat' | 'douyin' | 'h5' | 'unknown';
  pixijsVersion: string | null;
  checks: DoctorCheck[];
  summary: Record<DoctorStatus, number>;
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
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
  for (const key of ['dependencies', 'devDependencies']) {
    const value = manifest[key];
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    for (const name of Object.keys(value as Record<string, unknown>)) names.add(name);
  }
  return names;
}

function depVersion(manifest: Record<string, unknown> | null, name: string): string | null {
  if (!manifest) return null;
  for (const key of ['dependencies', 'devDependencies']) {
    const value = manifest[key];
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    const version = (value as Record<string, unknown>)[name];
    if (typeof version === 'string') return version;
  }
  return null;
}

async function readEntry(project: string, provider: GameDoctorReport['provider']): Promise<string | null> {
  const candidates =
    provider === 'h5'
      ? ['src/main.ts', 'src/main.js', 'src/index.ts', 'src/index.js']
      : ['game.ts', 'game.js'];
  for (const relative of candidates) {
    const path = join(project, relative);
    try {
      const info = await stat(path);
      if (!info.isFile() || info.size > 512 * 1024) continue;
      return await readFile(path, 'utf8');
    } catch {
      /* try next */
    }
  }
  return null;
}

function check(
  checks: DoctorCheck[],
  id: string,
  status: DoctorStatus,
  message: string,
): void {
  checks.push({ id, status, message });
}

export async function doctorGame(projectInput: string): Promise<GameDoctorReport> {
  const project = resolve(projectInput);
  if (!(await exists(project))) throw new Error(`项目不存在：${project}`);
  const profile = await detectProjectProfile(project);
  const provider: GameDoctorReport['provider'] =
    profile.detected.minigameProvider === 'wechat' ||
    profile.detected.minigameProvider === 'douyin'
      ? profile.detected.minigameProvider
      : profile.detected.pixijsH5
        ? 'h5'
        : 'unknown';
  const packageJson = await readJson(join(project, 'package.json'));
  const deps = dependencyNames(packageJson);
  const checks: DoctorCheck[] = [];
  const pixiVersion = profile.detected.pixijsVersion;
  const isMiniGame = provider === 'wechat' || provider === 'douyin';
  const entry = await readEntry(project, provider);

  if (profile.detected.pixijsH5 || profile.detected.wechatMinigame) {
    check(checks, 'project-kind', 'ok', `识别为 ${provider}`);
  } else if (profile.profile === 'wechat-miniprogram') {
    check(checks, 'project-kind', 'warn', '这是微信小程序，不是 PixiJS 小游戏');
  } else {
    check(checks, 'project-kind', 'warn', '未识别为 PixiJS H5 / 小游戏项目');
  }

  if (profile.detected.pixijsVersion) {
    const major = Number.parseInt(profile.detected.pixijsVersion.replace(/^[^\d]*/, ''), 10);
    check(
      checks,
      'pixijs-version',
      major === 8 ? 'ok' : 'warn',
      major === 8
        ? `PixiJS ${profile.detected.pixijsVersion}`
        : `PixiJS ${profile.detected.pixijsVersion}；官方 skill 面向 v8，请先迁移`,
    );
  } else {
    check(checks, 'pixijs-version', 'error', '未在 package.json 中找到 pixi.js');
  }

  if (provider === 'h5') {
    const hasHtml = (await exists(join(project, 'index.html'))) || (await exists(join(project, 'public', 'index.html')));
    check(checks, 'h5-entry', hasHtml ? 'ok' : 'warn', hasHtml ? '检测到 index.html' : '未检测到 index.html');
    const hasBuildScript =
      packageJson?.['scripts'] &&
      typeof packageJson['scripts'] === 'object' &&
      !Array.isArray(packageJson['scripts']) &&
      typeof (packageJson['scripts'] as Record<string, unknown>)['build'] === 'string';
    check(checks, 'h5-build', hasBuildScript ? 'ok' : 'warn', hasBuildScript ? '存在 build script' : 'package.json 缺少 build script');
  }

  if (isMiniGame) {
    const gameJson = await readJson(join(project, 'game.json'));
    check(checks, 'game-json', gameJson ? 'ok' : 'error', gameJson ? '检测到 game.json' : '小游戏缺少 game.json');
    const projectConfig = await readJson(join(project, 'project.config.json'));
    const compileType = typeof projectConfig?.['compileType'] === 'string' ? projectConfig['compileType'] : undefined;
    check(
      checks,
      'project-config',
      projectConfig && compileType === 'game' ? 'ok' : 'warn',
      projectConfig
        ? `project.config.json compileType=${compileType ?? '未设置'}`
        : '缺少 project.config.json',
    );
    if (gameJson) {
      const subpackages = Array.isArray(gameJson['subpackages'])
        ? gameJson['subpackages']
        : Array.isArray(gameJson['subPackages'])
          ? gameJson['subPackages']
          : [];
      check(
        checks,
        'subpackages',
        subpackages.length > 0 ? 'ok' : 'info',
        subpackages.length > 0 ? `配置了 ${subpackages.length} 个分包` : '未配置分包；请按包体预算评估',
      );
    }

    const adapterNames =
      provider === 'wechat'
        ? ['weapp-adapter', 'weapp-adapter.js', 'js/libs/weapp-adapter']
        : ['tt-adapter', 'tt-adapter.js'];
    const hasAdapter =
      adapterNames.some((name) => deps.has(name)) ||
      (await Promise.all(adapterNames.map((name) => exists(join(project, name))))).some(Boolean);
    check(
      checks,
      'adapter',
      hasAdapter ? 'ok' : 'warn',
      hasAdapter ? `检测到 ${provider} adapter` : `未检测到 ${provider} adapter；确认入口是否内联了适配层`,
    );

    if (entry) {
      const adapterIndex = Math.min(
        ...adapterNames.map((name) => {
          const index = entry.indexOf(name);
          return index >= 0 ? index : Number.POSITIVE_INFINITY;
        }),
      );
      const pixiIndex = entry.search(/(?:from\s+|import\s+|require\(\s*)['"]pixi\.js['"]/);
      if (pixiIndex >= 0 && adapterIndex !== Number.POSITIVE_INFINITY && pixiIndex < adapterIndex) {
        check(checks, 'adapter-order', 'error', 'PixiJS 在 adapter 之前加载；请先引入适配层');
      } else if (pixiIndex >= 0 && adapterIndex === Number.POSITIVE_INFINITY) {
        check(checks, 'adapter-order', 'warn', '入口未发现 adapter；确认适配层是否在别处加载');
      } else if (pixiIndex >= 0) {
        check(checks, 'adapter-order', 'ok', '入口中 adapter 位于 PixiJS 之前');
      }
      const hasUnsafeEval =
        deps.has('@pixi/unsafe-eval') || entry.includes('unsafe-eval') || entry.includes('pixi.js/unsafe-eval');
      check(
        checks,
        'unsafe-eval',
        hasUnsafeEval ? 'ok' : 'warn',
        hasUnsafeEval ? '检测到 unsafe-eval 兼容入口' : '未检测到 unsafe-eval 兼容；小游戏可能禁用 eval',
      );
      const hasIntlRisk = deps.has('@pixi/3d') || entry.includes('@pixi/3d');
      if (hasIntlRisk) {
        check(checks, 'intl', 'warn', '使用 @pixi/3d；小游戏可能缺少 Intl，请真机验证');
      }
    } else {
      check(checks, 'adapter-order', 'info', '未找到入口文件，跳过 adapter 顺序检查');
    }

    const toolName = provider === 'wechat' ? 'miniprogram-ci' : 'tt-minigame-ide-cli';
    check(
      checks,
      'upload-tool',
      deps.has(toolName) ? 'ok' : 'info',
      deps.has(toolName) ? `package.json 声明了 ${toolName}` : `未在 package.json 声明 ${toolName}；CI/上传前需要安装`,
    );
  }

  const summary: Record<DoctorStatus, number> = { ok: 0, warn: 0, error: 0, info: 0 };
  for (const item of checks) summary[item.status] += 1;

  return {
    project,
    provider,
    pixijsVersion: pixiVersion,
    checks,
    summary,
  };
}
