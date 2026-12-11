#!/usr/bin/env node
import { resolve } from 'node:path';
import { detectProjectProfile } from '../core/profile/detect.js';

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
  if (hasFlag(args, '--help') || hasFlag(args, '-h') || args[0] !== 'detect') {
    process.stdout.write(`opc-project-profile — 检测项目类型并推荐 OPC 能力 profile

用法：
  opc-project-profile detect --project <dir> [--format json|text]

只读读取项目文件，不写配置。支持 <project>/.opc/capabilities.json 覆盖：
  { "profile": "web-h5-php", "include": ["..."], "exclude": ["..."], "locale": "zh-cn" }
`);
    if (args[0] !== 'detect' && !hasFlag(args, '--help') && !hasFlag(args, '-h')) {
      process.exitCode = 2;
    }
    return;
  }

  const projectArg = argValue(args, '--project') ?? process.cwd();
  const format = argValue(args, '--format') ?? 'json';
  if (format !== 'json' && format !== 'text') throw new Error(`未知格式：${format}`);
  const report = await detectProjectProfile(resolve(projectArg));

  if (format === 'json') {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return;
  }

  process.stdout.write(`project: ${report.project}\n`);
  process.stdout.write(`profile: ${report.profile ?? 'unknown'} (confidence ${report.confidence})\n`);
  process.stdout.write(`recommended: ${report.recommended.capabilities.join(', ')}\n`);
  if (report.recommended.optionalCapabilities.length > 0) {
    process.stdout.write(`optional: ${report.recommended.optionalCapabilities.join(', ')}\n`);
  }
  if (report.reasons.length > 0) process.stdout.write(`reasons: ${report.reasons.join('; ')}\n`);
}

main().catch((error) => {
  process.stderr.write(`${(error as Error).message}\n`);
  process.exitCode = 1;
});
