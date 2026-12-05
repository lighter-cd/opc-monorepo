/**
 * convention-files.ts — 约定文件的状态派生生成器。
 *
 * 设计（见 docs/plan.md §五 / ADR-005）：目标项目的 `AGENTS.md`、`README.md`、
 * `CLAUDE.md`、`CODEBUDDY.md` **不是手写的模板填充物**，而是 `init` 依据项目
 * 当前状态自动派生：
 *   - `architecture.md`（用户填的技术形态）
 *   - 检测到的 skills（并列引用，无主次）
 *   - `.ai/project.json` 的 constraintsPath
 *   - `.ai/project_context.md`（init synthesize 阶段生成）
 *
 * `AGENTS.md` 是单一事实来源；`CLAUDE.md` / `CODEBUDDY.md` 为薄壳，强引用
 * `@AGENTS.md`。每次 init（或 `init --docs-only`）覆盖重新生成，天然防漂移。
 *
 * 纯确定性合成，不调用 LLM。
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SkillManager } from "../core/skill-manager.ts";
import { loadProjectConfig } from "../memory/project-config.ts";

/** 从 architecture.md 解析"技能声明"段：返回 skill id 列表（去重、清洗）。 */
export function parseArchitectureSkills(archText: string): string[] {
  const ids = new Set<string>();
  const push = (token: string): void => {
    const clean = token.trim().replace(/^`+|`+$/g, "").trim();
    if (/^[a-zA-Z0-9_-]{1,64}$/.test(clean)) ids.add(clean);
  };

  // 1. 顶部 YAML frontmatter 的 skills 字段：skills: [a, b] 或 skills: a, b
  const fm = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(archText);
  if (fm) {
    const fmBody = fm[1];
    const m = /skills\s*:\s*(\[[^\]]*\]|[^\n]*)/i.exec(fmBody);
    if (m) {
      const raw = m[1].trim();
      const list = raw.startsWith("[")
        ? raw.slice(1, -1).split(",")
        : raw.split(",");
      for (const t of list) {
        if (t.trim()) push(t);
      }
    }
  }

  // 2. `## 技能声明` 标题段下的 bullet 列表（`- lnmp-docker` 或 `- \`lnmp-docker\``）。
  //    仅解析该声明段——不扫描全文任意处的 `skills:` 行，否则文档中的说明性
  //    示例（如模板里"可写 skills: [id1, id2]"的提示语）会被误判为真实声明。
  const lines = archText.split("\n");
  let inSection = false;
  for (const line of lines) {
    const h = /^#{1,6}\s+(.*)$/.exec(line);
    if (h) {
      inSection = /技能声明/i.test(h[1].trim());
      continue;
    }
    if (inSection) {
      const bullet = /^[-*]\s+(.*)$/.exec(line);
      if (bullet) push(bullet[1]);
    }
  }

  return [...ids];
}

/**
 * 抽取 markdown 中某个二级标题（如 "技术栈"）到下一个**同级或更高级**标题之间
 * 的内容。更深的子标题（如 `### 2.1 后端技术栈`）属于该节内容，必须保留，
 * 否则 §2 这类只有子标题的节会被抽成空。
 */
function extractSection(md: string, headingIncludes: string): string | null {
  const lines = md.split("\n");
  let capturing = false;
  let level = 2;
  const out: string[] = [];
  for (const line of lines) {
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      const lvl = h[1].length;
      if (!capturing && lvl === 2 && h[2].trim().includes(headingIncludes)) {
        capturing = true;
        level = lvl;
        continue;
      }
      if (capturing && lvl <= level) break; // 同级或更高级标题 = 本节结束
      // 更深标题是本节的子内容：落到底部 push，保留在输出中
    }
    if (capturing) out.push(line);
  }
  const body = out.join("\n").trim();
  return body.length > 0 ? body : null;
}

function readText(path: string): string {
  try {
    return existsSync(path) ? readFileSync(path, "utf-8") : "";
  } catch {
    return "";
  }
}

function safeLoadSkillDescriptions(
  projectPath: string,
  skillIds: string[],
): Array<{ id: string; name: string; description: string }> {
  const manager = new SkillManager();
  const out: Array<{ id: string; name: string; description: string }> = [];
  for (const id of skillIds) {
    try {
      const s = manager.loadSkill(projectPath, id);
      out.push({ id: s.id, name: s.name, description: s.description });
    } catch {
      out.push({ id, name: id, description: "（技能定义未找到）" });
    }
  }
  return out;
}

export interface ConventionFilesResult {
  ok: boolean;
  errors: string[];
  /** 实际写入的文件路径列表。 */
  written: string[];
}

/**
 * 依据项目状态派生 AGENTS.md / CLAUDE.md / CODEBUDDY.md / README.md。
 * 覆盖写入（幂等、可重跑）。init 与 `init --docs-only` 共用。
 */
export function generateConventionFiles(
  projectPath: string,
  skillIds: string[],
): ConventionFilesResult {
  const errors: string[] = [];
  const written: string[] = [];

  const config = loadProjectConfig(projectPath);
  if (!config) {
    // docs-only 场景：项目未初始化（无 project.json）则无法派生。
    return { ok: false, errors: ["未找到 .ai/project.json，无法派生约定文件；请先运行 init。"], written };
  }

  const projectName = config.projectName || projectPath.split(/[\\/]/).pop() || "project";
  const archText = readText(join(projectPath, "documents", "architecture.md"));
  const contextText = readText(join(projectPath, ".ai", "project_context.md"));
  const constraintsPath = config.constraintsPath;

  const stackSection = extractSection(archText, "技术栈");
  const stackBlock = stackSection
    ? stackSection
    : "> 技术栈尚未在 `documents/architecture.md` 的 §2 技术栈 中填写，请补全后重跑 `opc-agent init --docs-only`。";

  const skills = safeLoadSkillDescriptions(projectPath, skillIds);
  const skillsBlock = skills.length
    ? skills
        .map((s) => `- **${s.id}** — ${s.name}：${s.description}`)
        .join("\n")
    : "> 未检测到任何技能（init 未在 architecture.md 找到声明，也未从项目栈推断）。";

  const constraintsBlock = constraintsPath
    ? `硬性约束文档：\`${constraintsPath}\`（相对项目根）。修改代码前先阅读该文档，其优先级高于本文件其它约定。`
    : "未配置硬性约束文档（init 未传入 --constraints）。";

  // ── AGENTS.md：单一事实来源 ───────────────────────────────────────────
  const agentsMd = [
    `# ${projectName} — 工程规范（AGENTS）`,
    "",
    "> 本文件是跨编程助手（Codex / Copilot / CodeBuddy / Claude Code 等）的**单一事实来源**。",
    "> 偏特化的 `CLAUDE.md` / `CODEBUDDY.md` 仅作薄壳，**强引用**本文件，不重复规范。",
    "> 本文件由 `opc-agent init` 依据项目状态自动派生；重跑 `init` 或 `opc-agent init --docs-only` 可重新生成（防漂移）。",
    "",
    "## 1. 技术栈",
    stackBlock,
    "",
    "## 2. 目录结构与 RAG 用法",
    "- 源码按上述技术栈组织；角色到实际路径的映射见 `.ai/project.json` 的 `structureMap`。",
    "- `.ai/rag/` 为文件式关键词知识索引（由 init 全量建立、CI 增量维护）。规划/开发时优先基于 RAG 检索上下文，而非盲猜。",
    "- 架构事实（无文件归属）以 `[ARCH]` chunk 存入索引，检索时以类型区分。",
    "- 项目上下文叙事见 `.ai/project_context.md`（init synthesize 阶段生成）。",
    "",
    "## 3. 已检测技能（并列引用，无主次）",
    skillsBlock,
    "",
    "## 4. 文档地图",
    "- 架构与设计文档总览：`documents/README.md`",
    "- 技术架构：`documents/architecture.md`",
    "- 业务域：`documents/business/README.md`",
    "- 项目上下文（init 生成）：`.ai/project_context.md`",
    "- ADR 决策记录：`documents/adr/`",
    "",
    "## 5. 硬性约束",
    constraintsBlock,
    "",
    "## 6. 输出约定",
    "- 以中文为主要沟通语言。",
    "- 提交信息、文档、代码注释以中文优先。",
    "",
  ].join("\n");

  // ── CLAUDE.md：Claude Code 专属薄壳 ──────────────────────────────────
  const claudeMd = [
    "# CLAUDE.md",
    "",
    "## 通用规范：AGENTS.md（强引用，必读）",
    "",
    "本文件仅补充 Claude Code 专属的执行约定，不重复工程规范。",
    "Claude Code 在读取本文件后，**必须同时读取并严格遵循 `AGENTS.md` 的全部内容**：",
    "`@AGENTS.md`",
    "",
    "## Claude Code 专属约定",
    "- 验证 / 构建命令以项目技术栈为准（见 AGENTS.md §1），例如 Node 项目 `npm run typecheck` / `npm test`。",
    "- 权限与工具边界遵循 AGENTS.md §5 的硬性约束。",
    "- 结构性代码变更由 CI 自动增量更新 RAG，无需手工维护索引；规划 / 开发前先检索 RAG 上下文。",
    "",
  ].join("\n");

  // ── CODEBUDDY.md：CodeBuddy 专属薄壳 ────────────────────────────────
  const codebuddyMd = [
    "# CODEBUDDY.md",
    "",
    "## 通用规范：AGENTS.md（强引用，必读）",
    "",
    "本文件仅补充 CodeBuddy 专属的交互约定，不重复工程规范。",
    "CodeBuddy 在读取本文件后，**必须同时读取并严格遵循 `AGENTS.md` 的全部内容**：",
    "`@AGENTS.md`",
    "",
    "## 交互约定（Interaction conventions）",
    "- 称呼：以 **机哥** 称呼用户。",
    "- 输出语言：以中文为主（见 AGENTS.md §6）。",
    "- 其余工程规范、命令、架构一律以 AGENTS.md 为准。",
    "",
  ].join("\n");

  // ── README.md：覆盖 create 的 stub，面向使用者与维护者 ──────────────
  const elevator =
    "本文档由 opc-agent 依据项目状态自动派生。技术形态见下方「技术栈」与 `documents/architecture.md`；工程规范见 [`AGENTS.md`](AGENTS.md)。";
  const readmeMd = [
    `# ${projectName}`,
    "",
    `${elevator}`,
    "",
    "## 技术栈",
    stackBlock,
    "",
    "## 快速开始",
    "> 按 `documents/architecture.md` 的部署与技术栈说明启动项目；本仓库由 opc-agent 管理，工程规范见 [`AGENTS.md`](AGENTS.md)。",
    "",
    "## 文档导航",
    "- 工程规范（单一事实来源）：[`AGENTS.md`](AGENTS.md)",
    "- 架构与设计文档总览：[`documents/README.md`](documents/README.md)",
    "- 技术架构：[`documents/architecture.md`](documents/architecture.md)",
    "- 业务域：[`documents/business/README.md`](documents/business/README.md)",
    "- 已检测技能与约束：见 [`AGENTS.md`](AGENTS.md) §3 / §5",
    "",
  ].join("\n");

  try {
    mkdirSync(projectPath, { recursive: true });
    const files: Array<[string, string]> = [
      ["AGENTS.md", agentsMd],
      ["CLAUDE.md", claudeMd],
      ["CODEBUDDY.md", codebuddyMd],
      ["README.md", readmeMd],
    ];
    for (const [name, content] of files) {
      writeFileSync(join(projectPath, name), content);
      written.push(name);
    }
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
  }

  return { ok: errors.length === 0, errors, written };
}
