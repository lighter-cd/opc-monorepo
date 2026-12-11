#!/usr/bin/env node
import { resolve } from 'node:path';
import { doctorCEngine } from '../core/doctor/c-engine.js';

function argValue(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  if (index < 0) return undefined;
  return args[index + 1];
}

function hasFlag(args: string[], name: string): boolean {
  return args.includes(name);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (hasFlag(args, '--help') || hasFlag(args, '-h') || args[0] !== 'doctor') {
    process.stdout.write(`opc-c-engine-doctor — C/SDL3 图形引擎只读诊断

用法：
  opc-c-engine-doctor doctor --project <dir> [--format json|text]

只读检查：profile、CMake C/SDL3、C 标准、编译数据库、警告/ASan、
Dockerfile 与工具链、clang-tidy/cppcheck/Valgrind、CTest、shaders、
SDL 入口、arena/所有权、build 产物忽略。
`);
    if (args[0] !== 'doctor' && !hasFlag(args, '--help') && !hasFlag(args, '-h')) process.exitCode = 2;
    return;
  }
  const project = resolve(argValue(args, '--project') ?? process.cwd());
  const format = argValue(args, '--format') ?? 'json';
  if (format !== 'json' && format !== 'text') throw new Error(`未知格式：${format}`);
  const report = await doctorCEngine(project);
  if (format === 'json') {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return;
  }
  process.stdout.write(`project: ${report.project}\nprofile: ${report.profile ?? 'unknown'}\n`);
  for (const item of report.checks) {
    process.stdout.write(`[${item.status}] ${item.id}: ${item.message}\n`);
  }
  process.stdout.write(
    `summary: ok=${report.summary.ok} warn=${report.summary.warn} error=${report.summary.error} info=${report.summary.info}\n`,
  );
}

main().catch((error) => {
  process.stderr.write(`${(error as Error).message}\n`);
  process.exitCode = 1;
});
