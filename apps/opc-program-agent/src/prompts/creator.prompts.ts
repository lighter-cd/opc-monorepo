/**
 * Prompt builders for CreatorAgent 的文档收敛阶段（creator 命令）。
 *
 * LLM 在这里只做一件事：把"问题 + 用户回答"改写成可并入正文的规则句。
 * 它不得新增文档里没有的事实，也不得改动文件（由工具白名单与 plan 模式约束）。
 */

import type { PendingItem } from "../utils/doc-converge.ts";

export const CREATOR_CONVERGE_SYSTEM_PROMPT = [
  "你是一位设计文档收敛助手（CreatorAgent.converge）。你的职责：",
  "1. 把文档「开放问题（待定）」里已被用户回答（`- re:`）的条目，改写成可并入正文的规则句；",
  "2. 为每个结论选择它应该归属的小节标题（必须是该文档中已存在的标题）；",
  "3. 严禁新增文档与回答中没有的事实、指标、方案；",
  "4. 严禁修改文件——只输出 JSON。",
].join("\n");

/**
 * 归并提示词：输入文档全文与已回答条目，输出每条目归属的小节与 bullet 文案。
 */
export function buildConvergePrompt(
  relPath: string,
  docText: string,
  items: PendingItem[],
): string {
  const qa = items
    .map(
      (it, i) =>
        `${i + 1}. 问题：${it.question}\n   回答：${it.answers.join(" / ")}`,
    )
    .join("\n");
  return [
    `## 文档\n${relPath}`,
    "",
    `## 文档全文（用于确定小节标题与既有措辞风格）\n${docText}`,
    "",
    `## 已回答的待定问题\n${qa}`,
    "",
    "Task: 为每条已回答的问题产出归入正文的 bullet。",
    "规则：",
    "- targetHeading 必须是该文档中**已存在**的小节标题（写标题文字即可，不要带 # 与编号）；多条可归入同一小节；",
    "- bullets 是 1-3 条陈述句（`- ` 开头，不要写 `- re:`），语气与该文档既有规则条目一致；",
    "- 只表达问题与回答已经确定的内容，回答里没提到的不要补；",
    "- questionIndex 对应上面问题列表的序号（从 1 开始）。",
    '输出 JSON: {"decisions": [{"questionIndex": 1, "targetHeading": "规则", "bullets": ["- 每天仅可解锁 1 次。"]}]}',
  ].join("\n");
}

/**
 * ADR 提示词：把已归并的结论写成决策记录的字段。
 */
export function buildAdrPrompt(
  decisions: Array<{ title: string; question: string; answer: string; relPath: string }>,
): string {
  const list = decisions
    .map(
      (d, i) =>
        `${i + 1}. 来源文档：${d.relPath}\n   问题：${d.question}\n   已定结论：${d.answer}`,
    )
    .join("\n");
  return [
    `## 已定结论\n${list}`,
    "",
    "Task: 为每条结论补齐 ADR 字段。",
    "规则：",
    "- title 是中文一句话决策标题；",
    "- background 说明为什么需要这个决策（问题陈述 + 约束），不臆造业务背景；",
    "- alternatives 给 2+ 个真实考虑过的备选，各附一句优缺点（可写「待评估」但至少 2 条）；",
    "- choice 写最终选择及其理由（以用户回答为准）；",
    "- consequences 给正面与负面后果各至少一条；",
    "- decisionIndex 对应上面列表序号（从 1 开始）。",
      '输出 JSON: {"adr": [{"decisionIndex": 1, "title": "...", "background": "...", "alternatives": ["方案 A：...", "方案 B：..."], "choice": "...", "consequences": ["正面：...", "负面：..."]}]}',
  ].join("\n");
}
