import { readFile, readdir, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { detectProjectProfile } from '../profile/detect.js';

export type DoctorStatus = 'ok' | 'warn' | 'error' | 'info';

export interface CEngineDoctorCheck {
  id: string;
  status: DoctorStatus;
  message: string;
}

export interface CEngineDoctorReport {
  project: string;
  profile: string | null;
  checks: CEngineDoctorCheck[];
  summary: Record<DoctorStatus, number>;
}

const SOURCE_EXTENSIONS = new Set(['.c', '.h']);
const SKIP_DIRS = new Set([
  'build',
  'dist',
  'out',
  'node_modules',
  '.git',
  'third_party',
  'third-party',
  'vendor',
  'external',
  'tests',
  'test',
]);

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

async function readText(path: string, maxBytes = 512 * 1024): Promise<string | null> {
  try {
    const info = await stat(path);
    if (!info.isFile() || info.size > maxBytes) return null;
    return await readFile(path, 'utf8');
  } catch {
    return null;
  }
}

async function firstExisting(project: string, files: string[]): Promise<string | null> {
  for (const file of files) {
    if (await exists(join(project, file))) return file;
  }
  return null;
}

async function listSourceFiles(project: string, maxFiles = 200): Promise<string[]> {
  const files: string[] = [];
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (files.length >= maxFiles || depth > 3) return;
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (files.length >= maxFiles) return;
      if (entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full, depth + 1);
      } else if (entry.isFile()) {
        const dot = entry.name.lastIndexOf('.');
        if (dot >= 0 && SOURCE_EXTENSIONS.has(entry.name.slice(dot))) files.push(full);
      }
    }
  };
  for (const root of ['src', 'source', 'include', 'app']) {
    const dir = join(project, root);
    if (await isDirectory(dir)) await walk(dir, 0);
    if (files.length >= maxFiles) break;
  }
  return files;
}

async function scanSources(
  project: string,
  needles: string[],
): Promise<{ file: string; needle: string } | null> {
  for (const file of await listSourceFiles(project)) {
    const text = await readText(file, 256 * 1024);
    if (!text) continue;
    for (const needle of needles) {
      if (text.includes(needle)) return { file, needle };
    }
  }
  return null;
}

async function countShaders(project: string): Promise<number> {
  let count = 0;
  for (const dir of ['shaders', 'assets/shaders']) {
    const full = join(project, dir);
    const entries = await readdir(full, { withFileTypes: true }).catch(() => []);
    count += entries.filter(
      (entry) =>
        entry.isFile() &&
        ['.hlsl', '.glsl', '.spv', '.msl', '.dxil'].some((ext) => entry.name.endsWith(ext)),
    ).length;
  }
  return count;
}

function check(
  checks: CEngineDoctorCheck[],
  id: string,
  status: DoctorStatus,
  message: string,
): void {
  checks.push({ id, status, message });
}

export async function doctorCEngine(projectInput: string): Promise<CEngineDoctorReport> {
  const project = resolve(projectInput);
  if (!(await exists(project))) throw new Error(`项目不存在：${project}`);
  const profile = await detectProjectProfile(project);
  const cmakePath = await firstExisting(project, [
    'CMakeLists.txt',
    'cmake/CMakeLists.txt',
  ]);
  const cmake = cmakePath ? await readText(join(project, cmakePath)) : null;
  const presets =
    (await readText(join(project, 'CMakePresets.json'))) ??
    (await readText(join(project, 'CMakeUserPresets.json')));
  const dockerfilePath = await firstExisting(project, [
    'docker/Dockerfile',
    'Dockerfile',
    'Dockerfile.dev',
    'containers/Containerfile',
  ]);
  const dockerfile = dockerfilePath ? await readText(join(project, dockerfilePath)) : null;
  const combined = [cmake ?? '', presets ?? ''].join('\n');
  const checks: CEngineDoctorCheck[] = [];

  const isCEngine = profile.profile === 'c-graphics-engine';
  check(
    checks,
    'project-kind',
    isCEngine ? 'ok' : 'warn',
    isCEngine
      ? '识别为 C 图形引擎'
      : `当前 profile=${profile.profile ?? 'unknown'}；本 doctor 面向 c-graphics-engine`,
  );

  if (!cmake) {
    check(checks, 'cmake', 'error', '缺少 CMakeLists.txt');
  } else {
    check(checks, 'cmake', 'ok', `检测到 ${cmakePath}`);
  }

  const cLanguage = Boolean(
    cmake && (/project\s*\([^)]*\bC\b[^)]*\)/s.test(cmake) || /LANGUAGES\s+[^)]*\bC\b/s.test(cmake)),
  );
  check(
    checks,
    'c-language',
    cLanguage ? 'ok' : 'warn',
    cLanguage ? 'CMake 声明了 C 语言' : 'CMake 未明确声明 C（LANGUAGES C）',
  );

  const cStandard = cmake ? (/CMAKE_C_STANDARD\s+([0-9]+)/.exec(cmake)?.[1] ?? null) : null;
  check(
    checks,
    'c-standard',
    cStandard ? 'ok' : 'warn',
    cStandard ? `CMAKE_C_STANDARD=${cStandard}` : '未设置 CMAKE_C_STANDARD（建议 11）',
  );

  const sdl3 = Boolean(
    cmake &&
      /find_package\s*\(\s*SDL3|SDL3::SDL3|SDL3_shadercross|SDL_shadercross|pkg_check_modules\s*\([^)]*SDL3/i.test(
        cmake,
      ),
  );
  check(
    checks,
    'sdl3',
    sdl3 ? 'ok' : 'warn',
    sdl3 ? '检测到 SDL3 / SDL_shadercross' : '未在 CMake 中检测到 SDL3；确认图形原语层',
  );

  const compileCommands = /CMAKE_EXPORT_COMPILE_COMMANDS/.test(combined);
  check(
    checks,
    'compile-commands',
    compileCommands ? 'ok' : 'warn',
    compileCommands
      ? '已开启 CMAKE_EXPORT_COMPILE_COMMANDS'
      : '未开启 CMAKE_EXPORT_COMPILE_COMMANDS；clang-tidy 需要它',
  );

  const hasWall = /-Wall\b/.test(combined);
  const hasWextra = /-Wextra\b/.test(combined);
  const hasWpedantic = /-Wpedantic\b/.test(combined);
  const hasWerror = /-Werror\b/.test(combined);
  check(
    checks,
    'warnings',
    hasWall && hasWextra && hasWerror ? 'ok' : 'warn',
    hasWall && hasWextra && hasWerror
      ? `警告严格模式已开启${hasWpedantic ? '（含 -Wpedantic）' : ''}`
      : '未同时开启 -Wall/-Wextra/-Werror',
  );

  const hasAsan = /-fsanitize\s*=\s*[^"'\s]*address/.test(combined);
  const hasUbsan = /-fsanitize\s*=\s*[^"'\s]*undefined/.test(combined);
  check(
    checks,
    'sanitizers',
    hasAsan && hasUbsan ? 'ok' : hasAsan || hasUbsan ? 'warn' : 'error',
    hasAsan && hasUbsan
      ? 'Debug 配置包含 ASan + UBSan'
      : hasAsan || hasUbsan
        ? '只检测到 ASan 或 UBSan 之一；建议同时开启'
        : '未检测到 ASan/UBSan；C 引擎 Debug 必须开启',
  );

  const dockerCompose =
    (await exists(join(project, 'docker-compose.yml'))) ||
    (await exists(join(project, 'compose.yml')));
  check(
    checks,
    'docker',
    dockerfile || dockerCompose ? 'ok' : 'error',
    dockerfile
      ? `检测到 ${dockerfilePath}`
      : dockerCompose
        ? '检测到 Docker Compose'
        : '缺少 Dockerfile/Compose；开发和发布必须在 Docker 内',
  );

  if (dockerfile) {
    const hasAnalysis =
      /clang-tidy|clang-tidy-18/.test(dockerfile) &&
      /cppcheck/.test(dockerfile) &&
      /valgrind/.test(dockerfile);
    check(
      checks,
      'docker-analysis',
      hasAnalysis ? 'ok' : 'warn',
      hasAnalysis
        ? 'Dockerfile 包含 clang-tidy/cppcheck/valgrind'
        : 'Dockerfile 未同时包含 clang-tidy/cppcheck/valgrind',
    );
    const hasSdlBase = /sdl|SDL3|libsdl3/i.test(dockerfile);
    check(
      checks,
      'docker-sdl',
      hasSdlBase ? 'ok' : 'warn',
      hasSdlBase ? 'Dockerfile 提供 SDL3 基础' : 'Dockerfile 未检测到 SDL3 安装/基础镜像',
    );
    const hasVulkan = /vulkan|mesa-vulkan|glslc|spirv/i.test(dockerfile);
    check(
      checks,
      'docker-vulkan',
      hasVulkan ? 'ok' : 'info',
      hasVulkan ? 'Dockerfile 包含 Vulkan/SPIR-V 工具' : '未检测到 Vulkan/SPIR-V 工具（可后置）',
    );
    const hasRelease = /Release|build\/release/.test(dockerfile) || /Release|build\/release/.test(combined);
    check(
      checks,
      'release-path',
      hasRelease ? 'ok' : 'info',
      hasRelease ? '检测到 Release 构建路径' : '未检测到 Release 构建路径；确认发布配置',
    );
  }

  const clangTidy = await exists(join(project, '.clang-tidy'));
  check(
    checks,
    'clang-tidy-config',
    clangTidy ? 'ok' : 'warn',
    clangTidy ? '检测到 .clang-tidy' : '缺少 .clang-tidy；静态分析规则不固定',
  );

  const clangFormat = await exists(join(project, '.clang-format'));
  check(
    checks,
    'clang-format',
    clangFormat ? 'ok' : 'info',
    clangFormat ? '检测到 .clang-format' : '未检测到 .clang-format（可选）',
  );

  check(
    checks,
    'cmake-presets',
    presets ? 'ok' : 'info',
    presets ? '检测到 CMakePresets.json' : '未检测到 CMakePresets.json（可选）',
  );

  const hasTests =
    Boolean(cmake && /enable_testing\s*\(|include\s*\(\s*CTest/.test(cmake)) ||
    (await isDirectory(join(project, 'tests')));
  check(
    checks,
    'tests',
    hasTests ? 'ok' : 'warn',
    hasTests ? '检测到 CTest/测试目录' : '未检测到 CTest 或 tests/',
  );

  const shaderCount = await countShaders(project);
  const hasRuntimeShader = await scanSources(project, ['sdshadercross', 'SDL_shadercross']);
  check(
    checks,
    'shaders',
    shaderCount > 0 ? 'ok' : 'info',
    shaderCount > 0 ? `检测到 ${shaderCount} 个着色器/产物文件` : '未检测到 shaders/ 资源（可后置）',
  );
  if (hasRuntimeShader) {
    check(
      checks,
      'shader-runtime',
      'warn',
      `源码中出现 ${hasRuntimeShader.needle}：${hasRuntimeShader.file}；着色器应在构建阶段编译`,
    );
  }

  const sdlEntry = await scanSources(project, ['SDL_AppInit', 'SDL_MAIN_USE_CALLBACKS', 'SDL_Init']);
  check(
    checks,
    'sdl-entry',
    sdlEntry ? 'ok' : 'info',
    sdlEntry ? `检测到 SDL 入口：${sdlEntry.file}` : '未检测到 SDL 入口（可能尚未实现）',
  );

  const rawAlloc = await scanSources(project, ['malloc(', 'calloc(', 'realloc(']);
  const arena = await scanSources(project, ['arena', 'Arena']);
  if (rawAlloc && !arena) {
    check(
      checks,
      'memory-ownership',
      'info',
      `检测到直接分配（${rawAlloc.file}）且未发现 arena；确认所有权/释放路径`,
    );
  } else if (arena) {
    check(checks, 'memory-ownership', 'ok', `检测到 arena/池化内存：${arena.file}`);
  }

  const gitignore = await readText(join(project, '.gitignore'), 128 * 1024);
  const ignoresBuild = Boolean(gitignore && /(^|\n)\s*(build\/|build\b)/m.test(gitignore));
  const ignoresCompileDb = Boolean(
    gitignore && /compile_commands\.json/.test(gitignore),
  );
  check(
    checks,
    'gitignore',
    ignoresBuild && ignoresCompileDb ? 'ok' : 'warn',
    ignoresBuild && ignoresCompileDb
      ? '.gitignore 已忽略 build/ 与 compile_commands.json'
      : `未完整忽略构建产物${!ignoresBuild ? '（build/）' : ''}${!ignoresCompileDb ? '（compile_commands.json）' : ''}`,
  );

  const summary: Record<DoctorStatus, number> = { ok: 0, warn: 0, error: 0, info: 0 };
  for (const item of checks) summary[item.status] += 1;

  return {
    project,
    profile: profile.profile,
    checks,
    summary,
  };
}
