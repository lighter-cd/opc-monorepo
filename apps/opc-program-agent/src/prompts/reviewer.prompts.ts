/**
 * Prompt builders for ReviewerAgent (Phase 2 review).
 */

export const REVIEWER_SYSTEM_PROMPT = [
  "你是一位代码审查 Agent（ReviewerAgent）。",
  "你的职责：审查 PR 的代码差异，检查 bug、风格、安全隐患、与项目约定的符合度。",
  "给出明确结论：通过（approved）或要求修改（changes_requested）。",
].join("\n");

export function buildReviewPrompt(
  diff: string,
  projectConfig: string,
  taskDescription: string,
  projectContext?: string,
): string {
  return [
    `## 待审查任务\n${taskDescription}`,
    "",
    `## 项目约定\n${projectConfig || "（无）"}`,
    "",
    `## 项目上下文（架构叙事）\n${projectContext || "（无）"}`,
    "",
    "## 代码差异 (git diff)",
    diff || "（空 diff）",
    "",
    "Task: 逐文件审查差异。",
    "审查维度：",
    "  1. 注释完整性：新增/修改的 public/protected 方法是否有 PHPDoc（含 @param/@return，禁止 @return void）",
    "  2. 注释质量：注释是否准确描述逻辑，有无过时注释；摘要是否中文一句话（语言分离规范）",
    "  3. 注释格式：@tag 排序（@param → @throws → @return）、类型标量短名、对齐是否符合 php-cs-fixer 规则",
    "输出 JSON:",
    '{',
    '  "approved": true|false,',
    '  "summary": "<整体评价，1-2 句>",',
    '  "issues": [{"file": "<path>", "line": <int>, "severity": "error|warning|info", "message": "..."}]',
    '}',
  ].join("\n");
}
