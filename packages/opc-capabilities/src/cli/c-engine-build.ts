#!/usr/bin/env node
import { resolve } from 'node:path';
import {
  planCEngineBuild,
  runCEngineBuild,
  type CEngineAction,
  type CEngineShaderPlatform,
} from '../core/build/c-engine-build.js';

function argValue(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  if (index < 0) return undefined;
  return args[index + 1];
}

function hasFlag(args: string[], name: string): boolean {
  return args.includes(name);
}

const ACTIONS: CEngineAction[] = ['image', 'build', 'test', 'analyze', 'release', 'shaders'];
const PLATFORMS: CEngineShaderPlatform[] = ['VULKAN', 'METAL', 'DXIL'];

function printPlan(plan: Awaited<ReturnType<typeof planCEngineBuild>>): void {
  process.stdout.write(`project: ${plan.project}\naction: ${plan.action}\nimage: ${plan.image}\n`);
  if (plan.dockerfile) process.stdout.write(`dockerfile: ${plan.dockerfile}\n`);
  for (const command of plan.commands) {
    process.stdout.write(`command: ${command.description}\n  ${command.argv.join(' ')}\n`);
  }
  for (const note of plan.notes) process.stdout.write(`note: ${note}\n`);
  process.stdout.write(
    `doctor: ok=${plan.doctor.summary.ok} warn=${plan.doctor.summary.warn} error=${plan.doctor.summary.error}\n`,
  );
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const action = args[0] as CEngineAction | undefined;
  if (
    hasFlag(args, '--help') ||
    hasFlag(args, '-h') ||
    !action ||
    !ACTIONS.includes(action)
  ) {
    process.stdout.write(`opc-c-engine-build — C/SDL3 图形引擎 Docker 构建（默认 dry-run）

用法：
  opc-c-engine-build image   --project <dir> [--image <tag>] [--dockerfile <path>] [--confirm]
  opc-c-engine-build build   --project <dir> [--build-type Debug|Release] [--jobs N] [--confirm]
  opc-c-engine-build test    --project <dir> [--jobs N] [--confirm]
  opc-c-engine-build analyze --project <dir> [--jobs N] [--confirm]
  opc-c-engine-build release --project <dir> [--jobs N] [--confirm]
  opc-c-engine-build shaders --project <dir> [--platform VULKAN|METAL|DXIL] [--confirm]
                             [--image <tag>] [--json]

安全：
  - 默认只打印 Docker 命令，不执行；
  - 加 --confirm 才执行 docker build/run；
  - 所有构建/测试/分析/发布在容器内；
  - 不接受任意 shell 字符串，命令由固定模板生成。
`);
    if (action && !ACTIONS.includes(action) && !hasFlag(args, '--help') && !hasFlag(args, '-h')) {
      process.exitCode = 2;
    }
    return;
  }

  const project = resolve(argValue(args, '--project') ?? process.cwd());
  const image = argValue(args, '--image');
  const dockerfile = argValue(args, '--dockerfile');
  const buildTypeRaw = argValue(args, '--build-type');
  if (buildTypeRaw && buildTypeRaw !== 'Debug' && buildTypeRaw !== 'Release') {
    throw new Error('--build-type 只能是 Debug 或 Release');
  }
  const platformRaw = argValue(args, '--platform') ?? 'VULKAN';
  if (!PLATFORMS.includes(platformRaw as CEngineShaderPlatform)) {
    throw new Error('--platform 只能是 VULKAN、METAL 或 DXIL');
  }
  const jobsRaw = argValue(args, '--jobs');
  const jobs = jobsRaw ? Number(jobsRaw) : undefined;
  if (jobs !== undefined && (!Number.isInteger(jobs) || jobs < 0 || jobs > 64)) {
    throw new Error('--jobs 必须是 0..64 的整数');
  }

  const options = {
    project,
    action,
    ...(image ? { image } : {}),
    ...(dockerfile ? { dockerfile } : {}),
    ...(buildTypeRaw ? { buildType: buildTypeRaw as 'Debug' | 'Release' } : {}),
    ...(jobs !== undefined ? { jobs } : {}),
    platform: platformRaw as CEngineShaderPlatform,
    confirm: hasFlag(args, '--confirm'),
  };

  const result = await runCEngineBuild(options);
  if (hasFlag(args, '--json')) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }
  if (result.dryRun) process.stdout.write('dry-run：未执行 Docker。加 --confirm 执行。\n');
  printPlan(result.plan);
  for (const item of result.results ?? []) {
    if (item.stdout.trim()) process.stdout.write(`${item.stdout.trim()}\n`);
    if (item.stderr.trim()) process.stderr.write(`${item.stderr.trim()}\n`);
  }
}

main().catch((error) => {
  process.stderr.write(`${(error as Error).message}\n`);
  process.exitCode = 1;
});
