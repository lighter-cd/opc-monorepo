#!/usr/bin/env node
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { scanProjects } from '../core/scan/index.js';

function argValue(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  if (index < 0) return undefined;
  return args[index + 1];
}

function hasFlag(args: string[], name: string): boolean {
  return args.includes(name);
}

function collectRoots(args: string[]): string[] {
  const roots: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] !== '--roots') continue;
    const value = args[i + 1];
    if (!value) continue;
    for (const item of value.split(',')) {
      if (item.trim()) roots.push(resolve(item.trim()));
    }
  }
  return roots;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (hasFlag(args, '--help') || hasFlag(args, '-h')) {
    process.stdout.write(`opc-project-scan — 只读扫描各编程助手的会话元数据

用法：
  opc-project-scan [--format jsonl|json|text] [--roots <dir[,dir]>] [--home <dir>]
                   [--max-projects <n>] [--timeout-ms <n>] [--dry-run]

默认只读：
  ~/.claude.json                          Claude Code 的 projects 键
  ~/.codex/sessions/**/rollout-*.jsonl    Codex 首行 session_meta.cwd
  ~/.local/share/opencode/opencode.db     opencode project 表
  $DSH_HOME/storages/workspace.json        DeepSeek Harness workspace path
  ~/.codebuddy/projects/**/*.jsonl        CodeBuddy 首行 cwd

不读取 prompt、回复、文件内容、环境变量、令牌。
`);
    return;
  }

  const format = argValue(args, '--format') ?? 'jsonl';
  if (!['jsonl', 'json', 'text'].includes(format)) {
    throw new Error(`未知格式：${format}`);
  }
  const home = resolve(argValue(args, '--home') ?? homedir());
  const maxProjects = Number(argValue(args, '--max-projects') ?? 500);
  const timeoutMs = Number(argValue(args, '--timeout-ms') ?? 15_000);
  const dryRun = hasFlag(args, '--dry-run');

  if (dryRun) {
    process.stderr.write('dry-run：仅检测元数据源，不输出项目路径。\n');
  }

  const report = await scanProjects({
    home,
    roots: collectRoots(args),
    maxProjects,
    timeoutMs,
  });

  for (const source of report.sources) {
    if (source.error) process.stderr.write(`[warn] ${source.kind}: ${source.error}\n`);
    else {
      process.stderr.write(
        `[scan] ${source.kind}: ${source.detected ? `detected, ${source.found} 条` : '未检测到'}\n`,
      );
    }
  }
  for (const warning of report.warnings) process.stderr.write(`[warn] ${warning}\n`);

  if (dryRun) {
    process.stdout.write(
      `OPC_PROJECT ${JSON.stringify({
        kind: 'summary',
        dryRun: true,
        sources: report.sources.map((source) => source.kind),
        projects: report.projects.length,
      })}\n`,
    );
    return;
  }

  if (format === 'json') {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return;
  }

  if (format === 'text') {
    for (const project of report.projects) {
      const agents = project.agents.map((agent) => agent.kind).join(',');
      process.stdout.write(
        `${project.exists ? '✓' : '✗'} ${project.confidence.padEnd(6)} ${project.path} [${agents}]\n`,
      );
    }
    return;
  }

  process.stdout.write(
    `OPC_PROJECT ${JSON.stringify({
      kind: 'meta',
      version: 1,
      generatedAt: report.generatedAt,
      home: report.home,
      roots: report.roots,
      sources: report.sources,
    })}\n`,
  );
  for (const project of report.projects) {
    process.stdout.write(
      `OPC_PROJECT ${JSON.stringify({
        kind: 'project',
        path: project.path,
        name: project.name,
        exists: project.exists,
        confidence: project.confidence,
        agents: project.agents,
        ...(project.lastUsedAt ? { lastUsedAt: project.lastUsedAt } : {}),
        evidence: project.evidence,
      })}\n`,
    );
  }
  process.stdout.write(
    `OPC_PROJECT ${JSON.stringify({
      kind: 'summary',
      projects: report.projects.length,
      truncated: report.truncated,
      warnings: report.warnings.length,
    })}\n`,
  );
}

main().catch((error) => {
  process.stderr.write(`opc-project-scan 失败：${(error as Error).message}\n`);
  process.exitCode = 1;
});
