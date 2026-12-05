/**
 * CreatorAgent — scaffold-only phase for create.
 *
 * 职责（见 docs/plan.md §三 / D3）：产出"作者就绪态"——建目录、复制
 * `templates/` 文档骨架（README stub + documents/）、建空 `.ai/`、写
 * `.gitignore`。**不包含技术栈决策、不生成代码脚手架、不装载/链接技能**：
 * 技术栈完全交给用户填写的 `documents/architecture.md` 与 init/dev 决定；
 * 技能由 init 依据 architecture.md 自动判别。
 *
 * 不做交互式"拷问"：用户按模板自行填充 documents/architecture.md 与
 * documents/business/README.md，作为后续 plan 的提示词依据。
 *
 * 另一半职责是**设计文档收敛**（`opc-agent creator`）：文档里的
 * `## N. 开放问题（待定）` 由用户以缩进 `- re: ...` 回答，命令把已回答
 * 的条目归并进正文、移除待定条目、并把决策写入 `documents/adr/`。
 * 确定性解析/改写/ADR 渲染全在 `src/utils/doc-converge.ts`，LLM 只管措辞。
 *
 * 还有**规划准备**（`opc-agent creator <p> plan`）：为从零项目落地
 * `.claude/skills` + `CLAUDE.md`（硬约束 `considerations-cn.md`、设计文档指针），
 * 再调起 claude CLI 的 plan 模式产出 `.ai/plan.md`。不直接做交互式拷问；
 * 该阶段不落流水线状态、不写 `.ai/project.json`。
 */

import {
  existsSync,
  mkdirSync,
  cpSync,
  writeFileSync,
  readFileSync,
  readdirSync,
  symlinkSync,
  rmSync,
  lstatSync,
  copyFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { BaseAgent } from "./base.agent.ts";
import { spawn } from "node:child_process";
import {
  applyMerge,
  headingBeforePending,
  nextAdrNumber,
  renderAdr,
  scanDocuments,
  slugify,
  type AdrContext,
  type DocScan,
  type PendingItem,
} from "../utils/doc-converge.ts";
import {
  CREATOR_CONVERGE_SYSTEM_PROMPT,
  buildAdrPrompt,
  buildConvergePrompt,
} from "../prompts/creator.prompts.ts";

/** opc_agent 安装根（src/agents/creator.agent.ts 的上两级）。 */
const AGENT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const TEMPLATES_DIR = join(AGENT_ROOT, "templates");

export interface CreatorResult {
  ok: boolean;
  projectPath: string;
  message: string;
}

export class CreatorAgent extends BaseAgent {
  constructor() {
    super("CreatorAgent");
  }

  async run(projectPath: string): Promise<CreatorResult> {
    return this.scaffoldProject(projectPath);
  }

  /** 创建最小项目骨架：目录 + 复制 templates/ 文档 + 空 .ai/ + .gitignore。 */
  scaffoldProject(projectPath: string): CreatorResult {
    const state = classifyDirectoryState(projectPath);
    if (state === "non-empty" || state === "hidden-only") {
      throw new Error(
        `create 目标目录已存在且不安全：${projectPath}。create 仅允许空目录或不存在的目录。`,
      );
    }

    mkdirSync(projectPath, { recursive: true });

    // 复制模板（README stub + documents/ 全部骨架）；幂等覆盖。
    if (existsSync(TEMPLATES_DIR)) {
      cpSync(TEMPLATES_DIR, projectPath, { recursive: true });
    } else {
      this.logger.warn(`未找到内置模板目录（${TEMPLATES_DIR}），跳过文档复制。`);
    }

    // 空 .ai/ 就绪态（init 时填充 project.json / rag / project_context.md）。
    mkdirSync(join(projectPath, ".ai"), { recursive: true });

    // 最小 .gitignore（不臆造技术栈特定的忽略项）。
    writeFileSync(
      join(projectPath, ".gitignore"),
      ["node_modules", ".env", "dist", ".DS_Store", ".ai/rag"].join("\n") + "\n",
    );

    return {
      ok: true,
      projectPath,
      message: `项目骨架已创建：${projectPath}（含 documents/ 模板与空 .ai/；技术栈与技能待 init 阶段依据 architecture.md 判别）`,
    };
  }

  // ── 设计文档收敛（creator 命令）──────────────────────────────────────

  /** scan：只读列出所有待定问题（标注已回答 / 未回答），不写任何文件。 */
  scanPending(projectPath: string): { ok: boolean; message: string } {
    const docs = scanDocuments(projectPath).filter(
      (d) => d.hasSection && d.items.length > 0,
    );
    const all = docs.flatMap((d) => d.items);
    const answered = all.filter((i) => i.answered).length;

    const lines: string[] = [];
    for (const doc of docs) {
      lines.push(`${doc.relPath}`);
      for (const item of doc.items) {
        const flag = item.answered ? "已回答" : "未回答";
        lines.push(`  [${flag}] ${item.question}`);
        for (const a of item.answers) lines.push(`        - re: ${a}`);
      }
    }

    const head =
      `待定问题：${all.length} 条（已回答 ${answered} / 未回答 ${all.length - answered}），` +
      `分布在 ${docs.length} 份文档。`;
    if (all.length === 0) {
      return { ok: true, message: "已收敛：documents/ 下没有任何待定问题。" };
    }
    const tail = answered > 0
      ? `下一步：opc-agent creator ${projectPath} converge（归并已回答的 ${answered} 条并写入 ADR）`
      : "下一步：在文档里用缩进 `- re: ...` 回答后，再跑 converge。";
    return { ok: true, message: [head, "", ...lines, "", tail].join("\n") };
  }

  /**
   * converge：把所有已回答的条目归并进文档正文、移除这些待定条目，并为每条
   * 决策写一份 ADR。未回答的保留并打印，等用户补答后再跑一次。
   */
  async convergeDocs(projectPath: string): Promise<{ ok: boolean; message: string }> {
    const docs = scanDocuments(projectPath).filter(
      (d) => d.hasSection && d.items.some((i) => i.answered),
    );
    const remaining = this.unansweredCount(projectPath);

    if (docs.length === 0) {
      return {
        ok: true,
        message: remaining > 0
          ? `无可归并的条目：尚有待定问题 ${remaining} 条未回答。请在文档里用缩进 \`- re: ...\` 回答后再跑 converge。`
          : "已收敛：无已回答条目，也没有未回答的待定问题。",
      };
    }

    const summary: string[] = [];
    let merged = 0;

    for (const doc of docs) {
      const text = readFileSync(doc.docPath, "utf-8");
      const answered = doc.items.filter((i) => i.answered);
      const insertions = await this.planInsertions(doc, text, answered, projectPath);
      const next = applyMerge(text, { removeAnswered: true, insertions });
      if (next !== text) {
        writeFileSync(doc.docPath, next, "utf-8");
        merged += answered.length;
      }
      for (const item of answered) {
        this.appendLedger(projectPath, {
          relPath: doc.relPath,
          question: item.question,
          answer: item.answers.join(" / "),
          date: new Date().toISOString().slice(0, 10),
        });
      }
      summary.push(
        `${doc.relPath}：归并 ${answered.length} 条，剩余待定 ${doc.items.length - answered.length} 条`,
      );
    }

    const adrMessage = await this.writeAdrs(projectPath);
    return {
      ok: true,
      message: [
        `已归并 ${merged} 条已回答的待定问题：`,
        ...summary,
        "",
        adrMessage,
        remaining > 0 ? `仍有 ${remaining} 条未回答，补答后再次运行 converge。` : "",
      ]
        .filter(Boolean)
        .join("\n"),
    };
  }

  /** adr：只为已归并但尚无 ADR 的决策补写 ADR（幂等）。 */
  async writeAdrs(projectPath: string): Promise<string> {
    const ledger = this.readLedger(projectPath);
    const adrDir = join(projectPath, "documents", "adr");
    const pending = ledger.filter((e) => {
      if (!e.adrFile) return true;
      return !existsSync(join(adrDir, e.adrFile));
    });

    if (pending.length === 0) {
      return "ADR：无待补写的决策（全部已记录）。";
    }

    const contexts = await this.planAdrContexts(pending, projectPath);
    mkdirSync(adrDir, { recursive: true });
    const written: string[] = [];
    for (let i = 0; i < pending.length; i++) {
      const entry = pending[i];
      const nnn = nextAdrNumber(adrDir);
      const ctx = contexts[i] ?? fallbackAdrContext(entry);
      // 中文标题 slugify 后无 ASCII 词时，退化为来源文档名（编号保证唯一）。
      const file = `adr-${nnn}-${adrSlug(ctx.title, entry.relPath)}.md`;
      writeFileSync(join(adrDir, file), renderAdr(nnn, ctx), "utf-8");
      entry.adrFile = file;
      written.push(file);
    }
    this.writeLedger(projectPath, ledger);
    return `ADR：新增 ${written.length} 份（${written.join(", ")}）。`;
  }

  // ── 规划阶段（creator plan）：为目标项目准备 claude 上下文并调起 plan 模式 ──

  /**
   * plan 阶段入口：先准备 claude 上下文（.claude/skills + CLAUDE.md + plan-brief），
   * 再直接 spawn `claude` CLI（BYOK）的 plan 模式产出建设计划，落盘 `.ai/plan.md`。
   * **不落流水线状态、不写 `.ai/project.json`**（否则 `isProjectInitialized` 误判、
   * 或 `latestActivePipeline` 把它当 dev/ci 续跑目标）。
   */
  async planProject(projectPath: string): Promise<{ ok: boolean; message: string }> {
    const prepared = this.prepareClaudeContext(projectPath);
    if (!prepared.ok) return prepared;

    this.logger.info(`claude 上下文已就绪：${prepared.message}`);
    const revising = existsSync(join(projectPath, ".ai", "plan.md"));
    const taskText =
      "读取当前项目下的 .ai/plan-brief.md，并严格按其指示（含可能的修订模式要求）产出或修订建设计划。";

    // 异步 spawn `claude` 二进制（BYOK）：plan 模式 + 只读工具，产出计划 JSON。
    // 不走 SDK 子代理：嵌套 Bash 调 claude 会被 SDK 权限层拦截（requires approval），
    // 直接 spawn 则绕开该限制，且 claude 仍能读取已落地的 CLAUDE.md 与 .claude/skills。
    // 用异步 spawn + 流式打印（而非 spawnSync），便于实时监视 claude 的工作状态。
    let stdout = "";
    let stderr = "";
    try {
      const code = await new Promise<number>((resolve, reject) => {
        this.logger.info(
          `claude 启动（plan 模式${revising ? "，修订模式" : ""}；实时输出见下方 [claude] 行；超时 20min）...`,
        );
        const child = spawn(
          "claude",
          [
            "-p", taskText,
            "--permission-mode", "plan",
            "--output-format", "json",
            "--allowedTools", "Read,Glob,Grep",
          ],
          { cwd: projectPath },
        );
        let lineBuf = "";
        const flushLines = () => {
          if (!lineBuf.includes("\n")) return;
          for (const ln of lineBuf.split("\n")) {
            if (ln.trim()) this.logger.info(`[claude] ${ln}`);
          }
          lineBuf = "";
        };
        child.stdout?.on("data", (d: Buffer | string) => {
          const s = d.toString();
          stdout += s;
          lineBuf += s;
          flushLines();
        });
        child.stderr?.on("data", (d: Buffer | string) => {
          const s = d.toString();
          stderr += s;
          this.logger.warn(`[claude:stderr] ${s.trimEnd()}`);
        });
        const timer = setTimeout(() => {
          child.kill("SIGTERM");
          reject(new Error("claude 超时（20min）被终止"));
        }, 20 * 60 * 1000);
        child.on("error", (err) => {
          clearTimeout(timer);
          reject(err);
        });
        child.on("close", (c) => {
          clearTimeout(timer);
          flushLines();
          resolve(c ?? 0);
        });
      });
      if (code !== 0 && !stdout.trim()) {
        throw new Error(`claude 退出码 ${code}：${stderr.slice(0, 300)}`);
      }
    } catch (err) {
      return {
        ok: false,
        message:
          `调用 claude CLI 失败：${err instanceof Error ? err.message : err}` +
          `（请确认 claude 已可用，另见上方 [claude] 日志）`,
      };
    }

    const planText = await this.resolvePlanText(stdout);
    if (!planText) {
      return {
        ok: false,
        message:
          `claude 未返回可用计划。原始输出：\n${stdout.slice(0, 500)}\n` +
          `请确认 claude 已可用且能读取本项目 CLAUDE.md 与 .claude/skills。`,
      };
    }

    const planPath = join(projectPath, ".ai", "plan.md");
    writeFileSync(planPath, planText, "utf-8");

    return {
      ok: true,
      message:
        `${prepared.message}\n${revising ? "修订" : "规划"}完成：建设计划已写入 ${planPath}（${planText.length} 字）。` +
        `\n下一步：人工评审 .ai/plan.md；后续「初始代码生成」阶段将消费该计划。`,
    };
  }

  /**
   * 为 plan 阶段准备目标项目的 Claude 上下文：链接 skills、落地硬约束、
   * 生成 CLAUDE.md 与规划任务说明（`.ai/plan-brief.md`）。**必须在调用 claude
   * 之前完成**，使 claude 在 plan 模式一开始就拥有可用的 skills 与约束。
   */
  prepareClaudeContext(projectPath: string): { ok: boolean; message: string } {
    const archPath = join(projectPath, "documents", "architecture.md");
    if (!existsSync(archPath)) {
      return {
        ok: false,
        message:
          `未找到 ${archPath}，无法解析技能声明。请先按模板填充 documents/architecture.md（含 \`skills:\` frontmatter）。`,
      };
    }

    // 1. 解析 architecture.md 的 skills 声明。
    const skillIds = this.readArchitectureSkills(archPath);
    // 2. 链接 skills 到 <project>/.claude/skills（优先 skills_cn，回退 skills_en）。
    const linked: string[] = [];
    const skipped: string[] = [];
    const skillsRoot = join(AGENT_ROOT, "vendor", "awesome_coding_skills");
    const skillsDir = join(projectPath, ".claude", "skills");
    mkdirSync(skillsDir, { recursive: true });
    for (const id of skillIds) {
      const src = existsSync(join(skillsRoot, "skills_cn", id))
        ? join(skillsRoot, "skills_cn", id)
        : join(skillsRoot, "skills_en", id);
      const dst = join(skillsDir, id);
      if (!existsSync(src)) {
        skipped.push(id);
        continue;
      }
      try {
        if ((existsSync(dst) && lstatSync(dst).isSymbolicLink()) || existsSync(dst)) {
          rmSync(dst, { recursive: true, force: true });
        }
        symlinkSync(src, dst, "dir");
        linked.push(id);
      } catch (err) {
        skipped.push(id);
        this.logger.warn(`链接技能 ${id} 失败：${err instanceof Error ? err.message : err}`);
      }
    }

    // 3. 落地硬约束文件（复制，使目标项目自包含；源缺失则改为绝对引用）。
    const consSrc = join(skillsRoot, "prompts", "considerations-cn.md");
    const consDst = join(projectPath, ".claude", "considerations-cn.md");
    const consPath = existsSync(consSrc)
      ? (copyFileSync(consSrc, consDst), ".claude/considerations-cn.md")
      : consSrc;

    // 4. 生成 CLAUDE.md（项目宪法：约束 + 技能路由 + 文档指针）。
    writeFileSync(join(projectPath, "CLAUDE.md"), this.generateClaudeMd(linked, consPath, skillIds), "utf-8");

    // 5. 写规划任务说明（claude plan 模式的输入）。若 .ai/plan.md 已存在，
    //    告知 claude 进入「修订模式」，在其基础上吸收用户决策而非从零重写。
    const planExists = existsSync(join(projectPath, ".ai", "plan.md"));
    writeFileSync(join(projectPath, ".ai", "plan-brief.md"), this.generatePlanBrief(planExists), "utf-8");

    const parts = [`已链接技能 ${linked.length} 个：${linked.join(", ") || "无"}`];
    if (skipped.length) parts.push(`未链接（源缺失）：${skipped.join(", ")}`);
    parts.push(`已生成 CLAUDE.md 与 .ai/plan-brief.md；已落地硬约束 ${consPath}`);
    return { ok: true, message: parts.join("；") };
  }

  /** 解析 architecture.md 的技能声明：YAML frontmatter `skills: [...]` 优先，退化识别 `## 0. 技能声明` 段。 */
  private readArchitectureSkills(archPath: string): string[] {
    const text = readFileSync(archPath, "utf-8");
    const parseList = (chunk: string): string[] => {
      const list = /\[(.*)\]/.exec(chunk);
      if (!list) return [];
      return list[1].split(",").map((s) => s.trim()).filter(Boolean);
    };
    const fm = /^---\s*\n([\s\S]*?)\n---/.exec(text);
    if (fm) {
      const line = fm[1].split("\n").find((l) => /^\s*skills\s*:/.test(l));
      if (line) {
        const ids = parseList(line);
        if (ids.length) return ids;
      }
    }
    const sec = /##\s*0\.\s*技能声明([\s\S]*?)(?:\n##\s|\Z)/i.exec(text);
    if (sec) {
      const line = sec[1].split("\n").find((l) => /skills\s*:/.test(l));
      if (line) {
        const ids = parseList(line);
        if (ids.length) return ids;
      }
    }
    return [];
  }

  /** 生成目标项目 CLAUDE.md（宪法级约束 + 技能路由 + 文档指针）。 */
  private generateClaudeMd(linked: string[], consPath: string, declared: string[]): string {
    const skillLine = declared.length
      ? declared.join("、")
      : "（未在 architecture.md 声明，请补全 `skills:` frontmatter）";
    const lines = [
      "# CLAUDE.md（由 opc_agent creator plan 生成）",
      "",
      "本文件为 Claude Code 项目约束。从零实现本项目时严格遵守。",
      "",
      "## 1. 硬约束（宪法级红线，必须遵循）",
      `- 阅读并遵循 \`${consPath}\` 的全部考虑事项；`,
      "- 绝对不提交 `.env`；所有敏感配置必须有默认值兜底；",
      "- 最小化修改、分层架构、禁止自动 commit；",
      "- .gitignore 只允许追加规则，不得删除既有项。",
      "",
      "## 2. 技能路由",
      `- 启用 \`.claude/skills/\` 下的技能（由 opc_agent 从 awesome_coding_skills 链接）：${skillLine}；`,
      "- 按技能 frontmatter 的 description 触发对应技能，不要无依据自行实现。",
      "",
      "## 3. 设计文档（规划与实现的事实来源）",
      "- 技术架构：`documents/architecture.md`",
      "- 业务逻辑：`documents/business/README.md` 及各模块文档",
      "- 已记录决策：`documents/adr/`",
      "- 规划任务说明（本次 plan 的输入）：`.ai/plan-brief.md`",
      "",
      "## 4. 当前阶段",
      "处于从零创建的「规划」阶段：先阅读上述约束与文档，再产出可执行的",
      "建设计划（不写实现代码）。",
      "",
    ];
    return lines.join("\n");
  }

  /** 生成规划任务说明（claude plan 模式的输入文件）。hasExistingPlan=true 时进入「修订模式」。 */
  private generatePlanBrief(hasExistingPlan: boolean): string {
    const lines = [
      "# 规划任务说明（由 opc_agent 生成，供 claude plan 模式消费）",
      "",
      "你是本项目的从零规划助手。请基于以下上下文产出/修订建设计划，**不要修改任何项目文件**"
        + "（plan 模式下你只能读取与产出计划，不会改动仓库）。",
      "",
      "## 输入（请先阅读）",
      "- 硬约束：`.claude/considerations-cn.md`",
      "- 技术架构：`documents/architecture.md`",
      "- 业务逻辑：`documents/business/README.md` 及 `documents/business/*.md`",
      "- 已定决策：`documents/adr/*.md`",
      "- 可用技能：`.claude/skills/`（按 description 触发）",
    ];
    if (hasExistingPlan) {
      lines.push(
        "- 上一版草稿：`.ai/plan.md`（**已存在，请在其基础上修订，不要从零重写**）",
      );
    }
    lines.push(
      "",
      "## 产出要求",
      "一份从零实现本项目的建设计划（中文、条理清晰的 markdown），至少包含：",
      "1. 里程碑（3-5 个，按依赖顺序；M0 为地基 + 契约 + 数据迁移，不含业务功能）；",
      "2. 任务分解（每条任务 = 一个 feature 分支一次能合，跨 ≤1 模块、≤3 目录、可验证）；",
      "3. 各模块的 API 端点清单（方法/路径/说明）与数据实体/表结构；",
      "4. 关键风险与缓解。",
      "",
    );
    if (hasExistingPlan) {
      lines.push(
        "## 修订模式（重要）",
        "检测到 `.ai/plan.md` 已存在，说明用户已评审并可能用 `- re:` 标注了待确认项的决策。请：",
        "1. 通读现有草稿，理解其结构与用户的 `- re:` 标注；",
        "2. 将每条 `- re:` 决策**吸收进正文**：在对应章节写明结论，并把原「待确认/开放问题」项中该决策标记为「✅ 已决」"
          + "（保留决策原意与可追溯性），随后将其从「待确认」清单移除或折叠；",
        "3. **完整保留**用户的所有其它编辑、批注与补充说明，不得丢弃；",
        "4. 若源文档（`documents/`、ADR）自上次规划后有变化，据实同步更新对应章节与数据模型；",
        "5. 输出**完整修订后的计划全文**（不是 diff，也不是只列改动）——下一步会整文件覆盖为你的输出，"
          + "未写进输出的内容会丢失；",
        "6. 不要引入新的未决问题，除非确实必要；如必须，仍集中列入「待确认」小节。",
        "",
      );
    } else {
      lines.push(
        "直接输出计划正文（不要包含本说明文件本身的内容）。",
        "",
      );
    }
    return lines.join("\n");
  }

  /**
   * 解析 claude -p --output-format json 的产物，得到「完整建设计划」文本。
   *
   * plan 模式下 claude 会把全量计划写进它自己的 `~/.claude/plans/<id>.md`，
   * 而在 `-p` 的 JSON `result` 字段里只回一段反思摘要（并附带该计划文件路径）。
   * 所以我们优先从 `result` 里抽取 plans 文件路径并读其内容作为计划正文；
   * 抽不到（或文件读不出）时，才回退到 `result` 文本本身。
   */
  private async resolvePlanText(raw: string): Promise<string> {
    const parsed = await this.parseLoose<{ result?: string }>(raw);
    const resultText =
      (parsed?.result && typeof parsed.result === "string" && parsed.result.trim())
        ? parsed.result.trim()
        : raw.trim();

    // 从 result 文本里抽取 claude 写出的计划文件路径（语言无关：只认
    // `<...>/.claude/plans/<...>.md` 或通用 `<...>/plans/<...>.md` 形态，
    // 用反引号/空白作为边界，避免把路径后面的说明文字也吃进来）。
    const pathMatch =
      /([^\s"`]+\.claude\/plans\/[^\s"`]+\.md)/.exec(resultText) ??
      /([^\s"`]+\/plans\/[^\s"`]+\.md)/.exec(resultText);
    if (pathMatch) {
      try {
        const p = pathMatch[1];
        if (existsSync(p)) {
          const content = readFileSync(p, "utf-8").trim();
          if (content) {
            this.logger.info(`已从 claude 计划文件读取全量计划：${p}`);
            return content;
          }
        }
      } catch (err) {
        this.logger.warn(`读取 claude 计划文件失败，回退到 result 文本：${err instanceof Error ? err.message : err}`);
      }
    }
    return resultText;
  }

  /** 一次 LLM 调用决定每条已回答问题归入哪个小节、写成什么 bullet。 */
  private async planInsertions(
    doc: DocScan,
    text: string,
    items: PendingItem[],
    projectPath: string,
  ): Promise<Array<{ heading: string; bullets: string[] }>> {
    const fallbackHeading = headingBeforePending(text) ?? "";
    const byHeading = new Map<string, string[]>();
    const push = (heading: string, bullets: string[]): void => {
      const cur = byHeading.get(heading) ?? [];
      cur.push(...bullets);
      byHeading.set(heading, cur);
    };

    const handled = new Set<number>();

    try {
      const res = await this.query({
        prompt: buildConvergePrompt(doc.relPath, text, items),
        systemPrompt: CREATOR_CONVERGE_SYSTEM_PROMPT,
        // 提示词已含文档全文；只允许 Read（allowedTools 为空数组等于不限制，
        // 反而会让模型跑工具耗掉轮次）。不用 plan 模式：它会把模型带成"写计划
        // 文件"的行为而不是返回 JSON。
        allowedTools: ["Read"],
        permissionMode: "default",
        maxTurns: 3,
        cwd: projectPath,
      });
      const parsed = res.ok
        ? await this.parseLoose<{
            decisions?: Array<{
              questionIndex?: number;
              targetHeading?: string;
              bullets?: string[];
            }>;
          }>(res.text)
        : null;
      if (!parsed) {
        this.logger.warn("归并措辞 LLM 输出无法解析为 JSON，走确定性降级。");
      }
      for (const d of parsed?.decisions ?? []) {
        const index = (d.questionIndex ?? 1) - 1;
        const item = items[index];
        if (!item) continue;
        const heading = d.targetHeading?.trim() || fallbackHeading;
        const bullets = (d.bullets ?? []).map((b) => b.trim()).filter(Boolean);
        if (!heading || bullets.length === 0) continue;
        push(heading, bullets);
        handled.add(index);
      }
    } catch (err) {
      this.logger.warn(
        `归并措辞 LLM 调用失败，走确定性降级：${err instanceof Error ? err.message : err}`,
      );
    }

    // 降级/补全：LLM 没覆盖到的条目（调用失败或漏项），用回答原文作为规则句。
    items.forEach((item, index) => {
      if (handled.has(index)) return;
      push(fallbackHeading, [toRuleSentence(item.answers[0])]);
    });

    return [...byHeading.entries()].map(([heading, bullets]) => ({ heading, bullets }));
  }

  /** 一次 LLM 调用把已定结论补成 ADR 字段。 */
  private async planAdrContexts(
    entries: LedgerEntry[],
    projectPath: string,
  ): Promise<Array<AdrContext | null>> {
    const list = entries.map((e) => ({
      title: shortTitle(e.question),
      question: e.question,
      answer: e.answer,
      relPath: e.relPath,
    }));
    try {
      const res = await this.query({
        prompt: buildAdrPrompt(list),
        systemPrompt: CREATOR_CONVERGE_SYSTEM_PROMPT,
        // 同上：结论文本全在提示词里，只允许 Read，不用 plan 模式。
        allowedTools: ["Read"],
        permissionMode: "default",
        maxTurns: 3,
        cwd: projectPath,
      });
      const parsed = res.ok
        ? await this.parseLoose<{
            adr?: Array<{
              decisionIndex?: number;
              title?: string;
              background?: string;
              alternatives?: string[];
              choice?: string;
              consequences?: string[];
            }>;
          }>(res.text)
        : null;
      if (!parsed) {
        this.logger.warn("ADR 字段 LLM 输出无法解析为 JSON，走确定性降级。");
      }
      return entries.map((e, i) => {
        const d = (parsed?.adr ?? []).find((x) => (x.decisionIndex ?? 0) === i + 1);
        if (!d || !d.title) return null;
        return {
          title: d.title,
          background: d.background ?? e.question,
          alternatives: d.alternatives ?? [],
          choice: d.choice ?? e.answer,
          consequences: d.consequences ?? [],
          date: e.date,
          relDocPath: e.relPath,
          question: e.question,
        };
      });
    } catch (err) {
      this.logger.warn(
        `ADR 措辞 LLM 调用失败，走确定性降级：${err instanceof Error ? err.message : err}`,
      );
      return entries.map(() => null);
    }
  }

  /**
   * 宽松解析模型输出：先走 parseJSON（剥代码围栏），失败则从散文里抽取最外层
   * JSON 对象。模型偶尔会在 JSON 前后加说明文字，直接 JSON.parse 会静默失败。
   */
  private async parseLoose<T>(text: string): Promise<T | null> {
    const direct = await this.parseJSON<T>(text);
    if (direct) return direct;
    const m = /\{[\s\S]*\}/.exec(text);
    if (!m) return null;
    try {
      return JSON.parse(m[0]) as T;
    } catch {
      return null;
    }
  }

  private unansweredCount(projectPath: string): number {
    return scanDocuments(projectPath)
      .flatMap((d) => d.items)
      .filter((i) => !i.answered).length;
  }

  // ── 决策台账（.ai/converge-decisions.jsonl；adr 阶段靠它补写，保证幂等）──

  private ledgerPath(projectPath: string): string {
    return join(projectPath, ".ai", "converge-decisions.jsonl");
  }

  private readLedger(projectPath: string): LedgerEntry[] {
    const p = this.ledgerPath(projectPath);
    if (!existsSync(p)) return [];
    return readFileSync(p, "utf-8")
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        try {
          return JSON.parse(line) as LedgerEntry;
        } catch {
          return null;
        }
      })
      .filter((e): e is LedgerEntry => e !== null);
  }

  private writeLedger(projectPath: string, entries: LedgerEntry[]): void {
    mkdirSync(join(projectPath, ".ai"), { recursive: true });
    writeFileSync(
      this.ledgerPath(projectPath),
      entries.map((e) => JSON.stringify(e)).join("\n") + "\n",
      "utf-8",
    );
  }

  private appendLedger(projectPath: string, entry: LedgerEntry): void {
    const ledger = this.readLedger(projectPath);
    const dup = ledger.some(
      (e) => e.relPath === entry.relPath && e.question === entry.question,
    );
    if (dup) return;
    this.writeLedger(projectPath, [...ledger, entry]);
  }
}

/** 台账条目：已归并的决策（供 adr 阶段补写，避免重复生成）。 */
export interface LedgerEntry {
  relPath: string;
  question: string;
  answer: string;
  date: string;
  adrFile?: string;
}

/** 把回答原文改成规则句（确定性降级用）。 */
function toRuleSentence(answer: string): string {
  const a = answer.trim().replace(/[。.]$/, "");
  return `- ${a}。`;
}

function adrSlug(title: string, relPath: string): string {
  const fromTitle = slugify(title);
  if (fromTitle !== "decision") return fromTitle;
  const base = relPath.split("/").pop()?.replace(/\.md$/, "") ?? "";
  return slugify(base) || "decision";
}

function shortTitle(question: string): string {
  const q = question
    .trim()
    .replace(/[，,]?\s*(待定|待确认|需与实现方案一并确认)[。.]?$/, "")
    .replace(/[。.，,；;]$/, "");
  return q.length > 30 ? `${q.slice(0, 30)}…` : q;
}

function fallbackAdrContext(entry: LedgerEntry): AdrContext {
  return {
    title: shortTitle(entry.question),
    background: `文档 \`${entry.relPath}\` 的开放问题：${entry.question}`,
    alternatives: [
      "方案 A：按作者答复执行（已采用）",
      "方案 B：维持待定，后续需求阶段再定（未采用：阻塞文档收敛）",
    ],
    choice: entry.answer,
    consequences: [
      "正面：待定问题收敛，文档可作为规划与开发依据",
      "负面：答复若变更需新增 ADR 替代本决策",
    ],
    date: entry.date,
    relDocPath: entry.relPath,
    question: entry.question,
  };
}

/** 目录状态分类：create 路径（含 resume 判定）与 init 前置校验共用。 */
export function classifyDirectoryState(projectPath: string): "missing" | "empty" | "hidden-only" | "non-empty" {
  if (!existsSync(projectPath)) return "missing";
  const entries = readdirSync(projectPath);
  if (entries.length === 0) return "empty";
  const visible = entries.filter((entry) => !entry.startsWith("."));
  if (visible.length === 0) return "hidden-only";
  return "non-empty";
}
