/**
 * Prompt builders for DeveloperAgent (Phase 2).
 */

import type { Task } from "../core/state-manager.ts";
import type { RAGSearchResult } from "../memory/rag-store.ts";

export function buildDevSystemPrompt(
  skillId: string | undefined,
  projectConfig: string,
): string {
  const lines = [
    "你是一位软件开发 Agent（DeveloperAgent）。",
    "你的职责：在独立 feature branch 上完成单个任务，编写代码并自测。",
  ];
  if (skillId) lines.push(`本项目遵循 Skill: ${skillId}，请遵循其规范。`);
  if (projectConfig) lines.push(`项目约定：${projectConfig}`);
  return lines.join("\n");
}

export function buildTaskPrompt(
  task: Task,
  ragContext: string,
  projectConfig: string,
  projectContext?: string,
): string {
  return [
    `## 任务 ID\n${task.id}`,
    `## 任务描述\n${task.description}`,
    `## 技术规格\n${task.technicalSpec}`,
    "",
    `## RAG 检索结果（代码定位参考）\n${ragContext || "（无）"}`,
    "",
    `## 项目配置\n${projectConfig || "（无）"}`,
    "",
    `## 项目上下文（架构叙事）\n${projectContext || "（无）"}`,
    "",
    "工作流程：",
    "1. 生成内部简短 Design Doc（一行概要即可，无需审核）；",
    "2. 编写/修改代码，遵循项目约定；",
    "3. 运行相关测试验证改动；",
    "4. 汇总改动，提交 commit。",
    "",
    "完成后输出总结（非 JSON）：改动了哪些文件、关键设计决策、测试结果。",
  ].join("\n");
}

export function buildSelfTestPrompt(task: Task): string {
  return [
    `任务 ${task.id} 已完成编码，请进行自测：`,
    "1. 运行项目测试命令（如有）；",
    "2. 若无测试，编写并运行一个最小验证脚本验证新代码可运行；",
    "3. 检查 TypeScript 类型（tsc --noEmit）或等价静态检查；",
    "4. 修复自测中发现的问题。",
    "",
    "完成后输出总结：测试结果与修复内容。",
  ].join("\n");
}

export function buildFixPrompt(task: Task, reviewComments: string): string {
  return [
    `你的任务 ${task.id} 未通过代码审查。`,
    "",
    `## 审查意见\n${reviewComments}`,
    "",
    "请逐条修复审查指出的问题，并重新自测。",
    "完成后输出总结：修复内容。",
  ].join("\n");
}
