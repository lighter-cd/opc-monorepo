/**
 * Prompt builders for PlannerAgent (Phase 1).
 */

import type { RAGSearchResult } from "../memory/rag-store.ts";

export const PLANNER_SYSTEM_PROMPT = [
  "你是一位软件研发规划 Agent（PlannerAgent）。你的职责：",
  "1. 检索项目知识库（RAG）与 .ai/project.json，理解项目现状；从零项目（无 RAG、无 .ai/project.json）则依据 documents/ 下的架构与业务文档规划；",
  "2. 用工具验证关键信息的真实性（如读取文件确认 RAG 指向的路径确实存在）；",
  "3. 从需求文档中识别所有独立需求，为每个需求编写技术规格，识别需求间的依赖关系；",
  "4. 输出成本与工时预估。",
].join("\n");

export function buildBatchPlanPrompt(
  requirementsText: string,
  ragContext: string,
  projectConfig: string,
  projectContext?: string,
  architectureDoc?: string,
  businessDoc?: string,
): string {
  return [
    `## 需求文档\n${requirementsText}`,
    "",
    `## 技术架构设计（documents/architecture.md）\n${architectureDoc || "（未提供；用户尚未填写架构文档）"}`,
    "",
    `## 业务域说明（documents/business/README.md）\n${businessDoc || "（未提供；用户尚未填写业务文档）"}`,
    "",
    `## RAG 检索结果\n${ragContext || "（无）"}`,
    "",
    `## 项目配置\n${projectConfig || "（无）"}`,
    "",
    `## 项目上下文（架构叙事）\n${projectContext || "（无）"}`,
    "",
    "Task: 从需求文档中识别出**所有独立需求**，为每个需求编写技术规格。",
    "规则：",
    "- 文档可能包含多个需求（`##` 标题、`---` 分隔、编号列表等），逐个识别，不得遗漏；",
    "- **id 必须原样使用需求中声明的 `[id]` 标记**（如 `## [user-register] 用户注册` 中的 `user-register`）——输入已硬性要求每条需求携带 id，你只负责透传，不得改写、替换或另造新 id；",
    "- 每个需求是一个独立开发单元，由单个开发者在一个 feature branch 上完成；",
    "- 需求间存在先后依赖时在 dependencies 中声明（引用其它需求的 id）；无依赖的需求保持独立以便并行开发；",
    "- technicalSpec 给出详细技术说明（涉及的文件路径、改动范围、接口约定等）。",
    '输出 JSON: {"requirements": [{"id": "user-register", "title": "<一句话标题>", "description": "<需求描述>", "technicalSpec": "<技术规格>", "dependencies": []}]}',
  ].join("\n");
}

export function buildCostEstimatePrompt(
  tasksText: string,
  dagText: string,
): string {
  return [
    `## 任务列表\n${tasksText}`,
    "",
    `## 依赖图\n${dagText}`,
    "",
    "Task: 给出整体工作量预估。",
    '输出 JSON: {"tshirt": "S|M|L|XL", "tokens": <预计token数>, "hours": <预计工时>, "reason": "<一句话理由>"}',
  ].join("\n");
}
