import { execFile } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { doctorCEngine, type CEngineDoctorReport } from '../doctor/c-engine.js';

export type CEngineAction = 'image' | 'build' | 'test' | 'analyze' | 'release' | 'shaders';
export type CEngineShaderPlatform = 'VULKAN' | 'METAL' | 'DXIL';

export interface CEngineBuildOptions {
  project: string;
  action: CEngineAction;
  image?: string;
  dockerfile?: string;
  buildType?: 'Debug' | 'Release';
  jobs?: number;
  platform?: CEngineShaderPlatform;
  confirm?: boolean;
}

export interface CEngineCommand {
  description: string;
  argv: string[];
}

export interface CEngineBuildPlan {
  project: string;
  action: CEngineAction;
  image: string;
  dockerfile: string | null;
  commands: CEngineCommand[];
  notes: string[];
  doctor: CEngineDoctorReport;
}

export interface CEngineBuildResult {
  dryRun: boolean;
  plan: CEngineBuildPlan;
  results?: Array<{ description: string; stdout: string; stderr: string }>;
}

const DEFAULT_IMAGE = 'opc-c-engine:local';
const SHADER_EXT: Record<CEngineShaderPlatform, string> = {
  VULKAN: 'spv',
  METAL: 'msl',
  DXIL: 'dxil',
};

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function detectDockerfile(project: string): Promise<string | null> {
  for (const file of ['docker/Dockerfile', 'Dockerfile', 'Dockerfile.dev']) {
    if (await exists(join(project, file))) return file;
  }
  return null;
}

function assertImage(image: string): string {
  const trimmed = image.trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._/:@-]*$/.test(trimmed)) {
    throw new Error(`非法镜像名：${image}`);
  }
  return trimmed;
}

function normalizeJobs(jobs: number | undefined): number {
  const value = jobs ?? 0;
  if (!Number.isInteger(value) || value < 0 || value > 64) {
    throw new Error('--jobs 必须是 0..64 的整数');
  }
  return value;
}

function dockerRun(project: string, image: string, script: string): string[] {
  return [
    'docker',
    'run',
    '--rm',
    '-v',
    `${project}:/work`,
    '-w',
    '/work',
    image,
    'bash',
    '-lc',
    script,
  ];
}

function buildScript(buildType: 'Debug' | 'Release', jobs: number): string {
  const dir = `build/${buildType.toLowerCase()}`;
  const parallel = jobs > 0 ? ` -j ${jobs}` : ' -j';
  return [
    `cmake -S . -B ${dir} -G Ninja`,
    `-DCMAKE_BUILD_TYPE=${buildType}`,
    '-DCMAKE_EXPORT_COMPILE_COMMANDS=ON',
    `&& cmake --build ${dir}${parallel}`,
  ].join(' ');
}

function testScript(jobs: number): string {
  return `${buildScript('Debug', jobs)} && ctest --test-dir build/debug --output-on-failure`;
}

function analyzeScript(jobs: number): string {
  const parallel = jobs > 0 ? ` -j ${jobs}` : ' -j';
  return [
    'cmake -S . -B build/tidy -G Ninja',
    '-DCMAKE_BUILD_TYPE=Debug',
    '-DCMAKE_EXPORT_COMPILE_COMMANDS=ON',
    `&& cmake --build build/tidy${parallel}`,
    '&& if command -v run-clang-tidy >/dev/null 2>&1; then run-clang-tidy -p build/tidy;',
    "else find src include -name '*.c' -print0 2>/dev/null | xargs -0 -r clang-tidy -p build/tidy; fi",
    '&& cppcheck --project=build/tidy/compile_commands.json',
    '--enable=warning,performance,portability',
    '--error-exitcode=1 --inline-suppr',
  ].join(' ');
}

function releaseScript(jobs: number): string {
  return [
    buildScript('Release', jobs),
    '&& ctest --test-dir build/release --output-on-failure',
    '&& cmake --install build/release --prefix dist',
  ].join(' ');
}

function shaderScript(platform: CEngineShaderPlatform): string {
  const ext = SHADER_EXT[platform];
  return [
    'mkdir -p build/shaders',
    '&& found=0',
    '&& for f in shaders/*.hlsl; do',
    '[ -e "$f" ] || continue;',
    'found=1;',
    `out="build/shaders/$(basename "\${f%.hlsl}").${ext}";`,
    `sdshadercross -DPLATFORM_${platform} -o "$out" "$f" || exit 1;`,
    'done',
    '&& if [ "$found" = "0" ]; then echo "no HLSL shaders found"; fi',
  ].join(' ');
}

export async function planCEngineBuild(options: CEngineBuildOptions): Promise<CEngineBuildPlan> {
  const project = resolve(options.project);
  const doctor = await doctorCEngine(project);
  const image = assertImage(options.image ?? DEFAULT_IMAGE);
  const jobs = normalizeJobs(options.jobs);
  const platform = options.platform ?? 'VULKAN';
  if (!(platform in SHADER_EXT)) throw new Error(`未知着色器平台：${platform}`);
  const buildType = options.buildType ?? 'Debug';
  if (buildType !== 'Debug' && buildType !== 'Release') {
    throw new Error('--build-type 只能是 Debug 或 Release');
  }

  const detected = await detectDockerfile(project);
  const dockerfile = options.dockerfile ?? detected;
  const resolvedDockerfile = dockerfile ? resolve(project, dockerfile) : null;
  if (dockerfile && !(await exists(resolvedDockerfile as string))) {
    throw new Error(`Dockerfile 不存在：${dockerfile}`);
  }

  const commands: CEngineCommand[] = [];
  const notes: string[] = [];

  if (options.action === 'image') {
    if (!dockerfile) throw new Error('项目缺少 Dockerfile；请用 --dockerfile 指定');
    commands.push({
      description: '构建开发/发布镜像',
      argv: ['docker', 'build', '-t', image, '-f', dockerfile, '.'],
    });
    notes.push('镜像构建只在 Dockerfile/依赖变化时需要');
  } else if (options.action === 'shaders') {
    if (!dockerfile && !detected) notes.push('未检测到 Dockerfile；按已有镜像执行');
    commands.push({
      description: `离线编译 HLSL 到 ${platform}`,
      argv: dockerRun(project, image, shaderScript(platform)),
    });
    notes.push('着色器产物写入 build/shaders/，应作为资源打包');
  } else {
    if (!dockerfile && !detected) notes.push('未检测到 Dockerfile；按已有镜像执行');
    if (options.action === 'build') {
      commands.push({
        description: `${buildType} 构建`,
        argv: dockerRun(project, image, buildScript(buildType, jobs)),
      });
    } else if (options.action === 'test') {
      commands.push({
        description: 'Debug 构建 + CTest',
        argv: dockerRun(project, image, testScript(jobs)),
      });
      notes.push('Debug 构建应包含 ASan/UBSan；失败视为阻断');
    } else if (options.action === 'analyze') {
      commands.push({
        description: 'clang-tidy + cppcheck 静态分析',
        argv: dockerRun(project, image, analyzeScript(jobs)),
      });
    } else if (options.action === 'release') {
      commands.push({
        description: 'Release 构建 + CTest + 安装到 dist/',
        argv: dockerRun(project, image, releaseScript(jobs)),
      });
      notes.push('发布产物在容器内生成，宿主机只负责签名/上传');
    }
  }

  if (
    (options.action === 'test' || options.action === 'analyze' || options.action === 'release') &&
    doctor.summary.error > 0
  ) {
    const ids = doctor.checks.filter((item) => item.status === 'error').map((item) => item.id);
    throw new Error(`C engine doctor 存在阻断项：${ids.join(', ')}`);
  }

  notes.push('所有命令默认 dry-run；加 --confirm 才执行 Docker');
  return {
    project,
    action: options.action,
    image,
    dockerfile: dockerfile ?? null,
    commands,
    notes,
    doctor,
  };
}

function execFileP(
  command: string,
  args: string[],
  cwd: string,
  timeoutMs = 60 * 60_000,
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolvePromise, reject) => {
    execFile(
      command,
      args,
      { cwd, timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024, windowsHide: true },
      (error, stdout, stderr) => {
        if (error) {
          const detail = String(stderr || stdout || '').trim();
          reject(new Error(`${command} 退出失败${detail ? `：${detail}` : ''}`));
          return;
        }
        resolvePromise({ stdout: String(stdout ?? ''), stderr: String(stderr ?? '') });
      },
    );
  });
}

export async function runCEngineBuild(options: CEngineBuildOptions): Promise<CEngineBuildResult> {
  const plan = await planCEngineBuild(options);
  if (options.confirm !== true) return { dryRun: true, plan };
  const results: Array<{ description: string; stdout: string; stderr: string }> = [];
  for (const command of plan.commands) {
    const [file, ...args] = command.argv;
    if (!file) throw new Error('命令为空');
    const result = await execFileP(file, args, plan.project);
    results.push({ description: command.description, ...result });
  }
  return { dryRun: false, plan, results };
}
