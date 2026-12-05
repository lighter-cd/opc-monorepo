/**
 * Prompt builders for InitializerAgent's four sub-phases:
 * calibrate -> ingest -> synthesize -> verify.
 */

import type { RAGSearchResult } from "../memory/rag-store.ts";

/** Generate the project-level guide map for downstream agents. */
export function buildSynthesisPrompt(
  projectName: string,
  structureMap: Record<string, string>,
  conventions: string[],
  fileSummaries: string,
  projectPath?: string,
): string {
  const mapText = Object.entries(structureMap)
    .map(([role, path]) => `- ${role}: ${path}`)
    .join("\n");
  const convText = conventions.length ? conventions.join("\n") : "（无，项目严格遵循 Skill 规范）";
  const summaryText = fileSummaries || "（无文件摘要）";

  return [
    `项目 ${projectName} 的初始化综合阶段。`,
    "",
    `## 项目根路径\n${projectPath ?? "（未提供，自行推断）"}`,
    "（如需读取文件确认事实，必须使用上述绝对路径，不要自行拼接路径）",
    "",
    "## 结构映射（标准角色 -> 实际路径）",
    mapText,
    "",
    "## 自定义约定",
    convText,
    "",
    "## 文件摘要",
    summaryText,
    "",
    "Task: 为后续 Agent 生成一份“导游图”，回答：这个项目是谁、长什么样、遵循什么规则？",
    "特别指出与 Skill 标准结构的任何偏差（如“本项目把 DTO 放在 /src/Dto，虽然 Skill 建议放 /src/Response”）。",
    "",
    "同时生成 architectureFacts：把架构级、项目级的事实拆成独立、可单条检索的短句（每条 1 句，含具体术语，如：",
    '- "后端使用 Slim 4 微框架，MVVM 分层：Controller→Service→Repository→Model。"',
    '- "LNMP 环境由 Docker Compose 编排，代码通过 volume 挂载。"',
    '- "前端使用微信小程序原生框架，mobx-miniprogram 管理状态。"',
    "）。事实覆盖：使用的主要框架/模式、目录组织方式、部署与运行环境、关键依赖关系。只写客观事实，不写文件名级细节（那是 CODE 层的事）。",
    '输出 JSON: {"projectName": "...", "description": "<2-3 sentences>", "conventions": ["..."], "keyPaths": {"<role>": "<path>"}, "architectureFacts": ["<独立架构事实句>", "..."]}',
  ].join("\n");
}

/**
 * 批量补摘要：对单个文件内所有无 docblock 的符号（legacy 代码）生成
 * 摘要与标签。一次 LLM 调用覆盖一个文件的全部缺失符号，控制 token 成本。
 */
export function buildSymbolsSummaryPrompt(
  filePath: string,
  symbols: Array<{ name: string; kind: string; lines: string }>,
  codeSnippets: string,
): string {
  const symbolText = symbols
    .map((s) => `- ${s.kind} ${s.name} (行 ${s.lines})`)
    .join("\n");
  return [
    `为文件中无注释的函数/方法生成中文摘要。`,
    "",
    `文件: ${filePath}`,
    "",
    "需要摘要的符号：",
    symbolText,
    "",
    "相关源码片段：",
    codeSnippets,
    "",
    "规则：",
    "1. 每个摘要 1 句，概括该函数做什么（行为+目的），不超过 40 字。",
    "2. tags: 2-4 个英文/拼音关键词（如 auth, jwt, user, cache），用于检索。",
    "3. 只输出 JSON，不要解释。",
    '输出 JSON: {"summaries": [{"name": "<符号名>", "summary": "...", "tags": ["..."]}]}',
  ].join("\n");
}

/**
 * 自愈修复（docblock-pipeline）：对单个文件内两类违规符号批量生成/翻译
 * 中文摘要——[生成] docblock 为空（按源码生成）；[翻译] 摘要非中文
 * （翻译首句，@tag 由写回层从源码原样保留，不经 LLM）。一次调用覆盖全文件。
 */
export function buildDocblockFixPrompt(
  filePath: string,
  symbols: Array<{ name: string; kind: string; lines: string; fix: "generate" | "translate"; current: string }>,
  codeSnippets: string,
): string {
  const symbolText = symbols
    .map((s) => `- ${s.kind} ${s.name} (行 ${s.lines}) [${s.fix === "generate" ? "生成" : "翻译"}]${s.current ? ` 现有注释: ${s.current.slice(0, 80)}` : ""}`)
    .join("\n");
  return [
    `为文件中注释不合规的符号生成或翻译中文摘要。`,
    "",
    `文件: ${filePath}`,
    "",
    "符号清单（[生成]=docblock 为空需生成，[翻译]=现有摘要非中文需翻译）：",
    symbolText,
    "",
    "相关源码片段：",
    codeSnippets,
    "",
    "规则：",
    "1. 每个摘要 1 句，概括该函数做什么（行为+目的），不超过 40 字。",
    "2. [生成] 的符号附带 tags: 2-4 个英文/拼音关键词（如 auth, jwt, user, cache），用于检索。",
    "3. [翻译] 的符号只输出翻译后的中文摘要；不要输出或修改 @tag（写回层从源码原样保留）。",
    "4. 只输出 JSON，不要解释。",
    '输出 JSON: {"summaries": [{"name": "<符号名>", "summary": "...", "tags": ["..."]}]}',
  ].join("\n");
}

/** Self-verification: judge whether RAG results answer a test question. */
export function buildVerifyPrompt(
  question: string,
  results: RAGSearchResult[],
): string {
  const resultText = results
    .map(
      (r, i) =>
        `${i + 1}. [${r.score.toFixed(2)}] [${r.chunk.type}] ${r.chunk.filePath || "(架构)"} (${r.chunk.role}) — ${r.chunk.summary}`,
    )
    .join("\n");
  return [
    `测试问题：${question}`,
    "",
    "RAG 检索结果：",
    resultText,
    "",
    "Task: 判断检索结果是否能准确回答该问题（即文件路径与问题主题相关）。",
    '输出 JSON: {"relevant": true|false, "reason": "<一句话说明>"}',
  ].join("\n");
}
