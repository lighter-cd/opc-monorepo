/**
 * Prompt builders for CIOperatorAgent (Phase 3).
 */

export function buildBugFixTaskPrompt(
  testOutput: string,
  projectConfig: string,
): string {
  return [
    "CI 集成测试失败。请分析错误日志，生成一个 Bug 修复任务。",
    "",
    "## 测试输出",
    testOutput.slice(0, 8000) || "（无输出）",
    "",
    "## 项目配置",
    projectConfig || "（无）",
    "",
    '输出 JSON: {"description": "<一句话问题描述>", "technicalSpec": "<分析后的修复要点，含涉及文件>", "dependencies": []}',
  ].join("\n");
}
