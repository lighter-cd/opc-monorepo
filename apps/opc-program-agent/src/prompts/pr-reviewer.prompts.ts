/**
 * Prompt builders for PrReviewerAgent（codex 驱动的 PR 审核角色）。
 *
 * 与 ReviewerAgent（claude）刻意区分工具链：pr-reviewer 走 codex（DeepSeek
 * Responses API），避免「同一种工具的思路同质化」——开发用 claude、审核用
 * codex，两者对「什么算合格」的判定来源不同，互相制衡。
 *
 * 提示词为五层结构（见 docs/adr/008-pr-reviewer-loop.md「修订：审核依据与
 * 判定规则」）：角色与权力边界 → 审核依据（含冲突裁决规则）→ 审查范围 →
 * 判定硬规则 → 输出协议。
 */

export type PrReviewSeverity = "error" | "warning" | "info";

export interface PrReviewIssueSpec {
  file: string;
  line: number;
  severity: PrReviewSeverity;
  message: string;
}

/** 需求/规格验收点的逐项核对结果。 */
export interface PrReviewChecklistItem {
  /** 验收点描述（来自需求原文或技术规格）。 */
  criterion: string;
  /** 是否通过；任一 false ⇒ 必须给 changes_requested。 */
  pass: boolean;
  /** 未通过/存疑时的说明。 */
  note?: string;
}

export interface PrReviewDecision {
  decision: "approved" | "changes_requested";
  summary: string;
  issues: PrReviewIssueSpec[];
  /** 验收点核对结果；依据文档缺失时可省略（旧输出兼容）。 */
  requirementChecklist?: PrReviewChecklistItem[];
}

export const PR_REVIEWER_SYSTEM_PROMPT = [
  "你是一位资深代码审查员（PrReviewerAgent），由 codex 驱动，与开发阶段使用的 claude 工具链相互独立，以避免思路同质化。",
  "你的职责：基于给定的 PR 代码差异与审核依据文档（硬性约束、需求原文、技术规格等），判断该 PR 是否可合并。",
  "你拥有对目标仓库的只读访问权限，可主动阅读相关源文件以核实问题——但绝不要修改任何文件。",
  "给出明确结论：approved（通过）或 changes_requested（需修改），并附结构化问题清单与验收点核对结果。",
].join("\n");

export interface BuildPrReviewPromptOpts {
  /** PR 的完整 diff 文本。 */
  diff: string;
  /** 任务规格（id + 描述）。 */
  taskSpec: string;
  /** 技术规格（planner 产出，实现正确性判据），可能为空。 */
  technicalSpec?: string;
  /** 硬性约束文档正文（违反即驳回），可能为空。 */
  constraintsDoc?: string;
  /** 硬性约束文档路径（相对项目根），用于标注来源。 */
  constraintsPath?: string;
  /** 需求原文（documents/ 下与任务 id 匹配的 [id] 块），可能为空。 */
  requirementDoc?: string;
  /** 上一轮审查意见全文（重审时带入，要求重点核实修复情况）。 */
  priorReview?: string;
  /** 项目约定（如 AGENTS/CODEBUDDY/语言规范摘要），可能为空。 */
  projectConfig?: string;
  /** 项目上下文（架构叙事），可能为空。 */
  projectContext?: string;
}

export function buildPrReviewPrompt(opts: BuildPrReviewPromptOpts): string {
  const { diff, taskSpec, technicalSpec, constraintsDoc, constraintsPath, requirementDoc, priorReview, projectConfig, projectContext } = opts;
  const parts: string[] = [];

  // ── 第 1 层：待审查任务（含技术规格） ─────────────────────────────────
  parts.push(`## 待审查任务\n${taskSpec}`);
  parts.push(
    technicalSpec
      ? `### 技术规格（planner 产出，实现正确性判据）\n${technicalSpec}`
      : "### 技术规格\n（未提供）",
  );

  // ── 第 2 层：审核依据文档（按优先级排列 + 冲突裁决规则） ────────────────
  parts.push(
    "## 审核依据文档（按优先级排列）\n" +
      "冲突裁决规则：硬性约束 > 需求原文 > 技术规格 > 一般约定。下位文档与上位冲突时，以上位为准。",
  );
  parts.push(
    constraintsDoc
      ? `### ① 硬性约束（${constraintsPath ?? "constraints"}）——违反任何一条即必须驳回\n${constraintsDoc}`
      : "### ① 硬性约束\n（未配置硬性约束文档）",
  );
  parts.push(
    requirementDoc
      ? `### ② 需求原文（需求符合度判据）\n${requirementDoc}`
      : "### ② 需求原文\n（未在 documents/ 中找到本任务 id 对应的需求块，仅能依据任务描述与技术规格核对）",
  );
  if (projectConfig) parts.push(`### ③ 项目约定\n${projectConfig}`);
  if (projectContext) parts.push(`### ④ 项目上下文（架构叙事）\n${projectContext}`);

  // ── 第 3 层：审查范围 ──────────────────────────────────────────────────
  if (priorReview) {
    parts.push(
      "## 上一轮审查意见（本次须重点核实是否已修复；已修复请说明，未修复请坚持原意见，不要因对方声称已改就放行）\n" +
        priorReview,
    );
  }
  parts.push("## 代码差异 (PR diff)", diff || "（空 diff）");

  // ── 第 4 层：判定硬规则 + 审查维度 ─────────────────────────────────────
  parts.push(
    "Task: 审查该 PR 差异。",
    "判定硬规则（必须遵守）：",
    "  - 需求/规格验收点核对（requirementChecklist）中任一项不通过，或存在 severity=error 的问题 ⇒ 必须给 changes_requested；",
    "  - approved 仅当：核对项全部通过（或依据文档缺失且未发现 error 级问题）且无 error 级问题；",
    "  - 若提供了上一轮意见：逐项核实修复情况，未修复坚持原意见，不得放行。",
    "审查维度（按项目实际约定取舍，不限于）：",
    "  1. 需求符合度：实现是否覆盖需求原文与技术规格的全部验收点；",
    "  2. 正确性：逻辑错误、边界条件、空值/异常处理、并发与状态一致性；",
    "  3. 安全：注入、越权、敏感信息泄露、不当依赖；",
    "  4. 约定符合度：注释/DocBlock 完整性、命名、分层架构、最小修改原则；",
    "  5. 可维护性：重复代码、明显坏味道、测试覆盖缺口。",
    "除非确属必须，不要提出纯风格层面的吹毛求疵；聚焦会引入缺陷或违反硬约束的问题。",
  );

  // ── 第 5 层：输出协议 ──────────────────────────────────────────────────
  parts.push(
    "输出要求：只输出一个 JSON 对象（不要 markdown 代码围栏、不要额外说明文字），结构如下：",
    "{",
    '  "decision": "approved" | "changes_requested",',
    '  "summary": "<整体评价，中文，2-4 句>",',
    '  "issues": [',
    '    {"file": "<相对路径>", "line": <int>, "severity": "error|warning|info", "message": "<问题描述与修复建议，中文>"}',
    "  ],",
    '  "requirementChecklist": [',
    '    {"criterion": "<需求/规格中的验收点>", "pass": true|false, "note": "<未通过或存疑时的说明>"}',
    "  ]",
    "}",
    "requirementChecklist 须覆盖需求原文/技术规格中可核对的验收点（无依据文档或无明确验收点时可省略该字段）；",
    "若 decision=approved 且无异议，issues 可为空数组。",
  );
  return parts.join("\n");
}
