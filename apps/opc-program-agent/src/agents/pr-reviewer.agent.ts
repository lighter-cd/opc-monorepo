/**
 * PrReviewerAgent — PR 审核角色（codex 驱动，独立于开发用的 claude 工具链）。
 *
 * 职责（见 docs/adr/008-pr-reviewer-loop.md）：对「已提 PR」的任务做独立审核，
 * 审核依据按优先级注入（硬约束正文 > 需求原文 > technicalSpec > 一般约定，均从
 * `.ai/` 与 `documents/` 现状派生），并对结论做代码级判定校验（空 diff 不放行、
 * approved 与 error 意见互斥、issues 可执行性）。产出结构化结论
 * （approved / changes_requested）+ 问题清单 + 验收点核对（requirementChecklist），
 * 落盘到本地镜像 `.ai/pr-reviews/<taskId>-r<N>.md`（作为下一轮重做轮与人工复核的
 * 权威输入），可选回写到 Gitee PR 评论，并回写任务状态：
 *   - approved            → PR_APPROVED（DAG 的完成态，父任务方可派发）
 *   - changes_requested   → PR_REJECTED（派发器会再次派发 dev-worker 重做）
 *   - 审核进程崩溃/解析失败 → 回退 PR_SUBMITTED（下一轮可重试；反复失败最终由 REVIEW_MAX_ATTEMPTS 升 BLOCKED）
 *
 * 不自行归并 PR：归并（git 写主分支）由 ReviewerAgent.mergePr 负责，且默认不自动触发
 * （merge 默认关闭，需显式 --merge），避免审核角色同时持有「判定 + 写主分支」两项权力。
 */

import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";
import { BaseAgent } from "./base.agent.ts";
import {
  StateManager,
  latestActivePipeline,
  type Task,
} from "../core/state-manager.ts";
import {
  loadProjectConfig,
  loadProjectConfigView,
  loadProjectContext,
  pipelinesDirPath,
} from "../memory/project-config.ts";
import {
  ensurePrReviewsGitignore,
  prReviewsDir,
  readLatestPrReview,
} from "../core/worktree.ts";
import {
  createPrReviewProvider,
  parsePrNumber,
  type PrReviewProvider,
} from "../tools/pr.ts";
import { gitDiff, gitRemoteUrl, resolveMainBranch } from "../tools/git.tool.ts";
import { getConfig } from "../config.ts";
import { sendFeishu, buildTag } from "../utils/notify.ts";
import {
  PR_REVIEWER_SYSTEM_PROMPT,
  buildPrReviewPrompt,
  type PrReviewDecision,
  type PrReviewIssueSpec,
} from "../prompts/pr-reviewer.prompts.ts";
import { parseRequirementBlocks } from "../utils/requirement-parser.ts";

/** codex 审核超时（毫秒）：25 分钟，对齐 creator plan 的 20min 量级，给深度审查留余量。 */
const CODEX_TIMEOUT_MS = 25 * 60 * 1000;

export interface PrReviewOptions {
  projectPath: string;
  taskId: string;
  /** 把审核摘要作为评论回写到 PR（默认 false）。 */
  post?: boolean;
  /** 审核通过后归并 PR（默认 false；归并写主分支，属高风险操作，需显式开启）。 */
  merge?: boolean;
  /** --local：无远程 PR，仅本地审核（本角色通常由非 local 的 PR_SUBMITTED 触发，此处保留以兼容手工调用）。 */
  local?: boolean;
}

export interface PrReviewResult {
  ok: boolean;
  taskId: string;
  message: string;
  /** 解析到的结论（崩溃/解析失败时为 undefined）。 */
  decision?: "approved" | "changes_requested";
}

function safeId(taskId: string): string {
  return taskId.replace(/[^A-Za-z0-9_-]/g, "_");
}

// ── 审核依据收集（状态派生，不新增配置；见 ADR-008 修订节） ────────────────

/** 审核依据文档注入预算（字符数）：约束/需求 8k、规格 4k；diff 维持 120k。 */
const BASIS_LIMITS = { constraints: 8_000, requirement: 8_000, spec: 4_000 } as const;

interface ReviewBasis {
  /** 硬性约束文档正文（constraintsPath 指向）。 */
  constraintsDoc?: string;
  constraintsPath?: string;
  /** 需求原文（documents/ 下与任务 id 匹配的 [id] 块）。 */
  requirementDoc?: string;
  /** 技术规格（planner 产出）。 */
  technicalSpec?: string;
  /** 注入了哪些依据及截断情况（报告审计用）。 */
  sources: string[];
}

function truncate(text: string, limit: number): { text: string; truncated: boolean } {
  return text.length <= limit ? { text, truncated: false } : { text: text.slice(0, limit), truncated: true };
}

function readTextSafe(path: string): string | undefined {
  try {
    return existsSync(path) ? readFileSync(path, "utf-8") : undefined;
  } catch {
    return undefined;
  }
}

/** 在 documents/（排除 adr/）下递归查找含 `[taskId]` 需求块的文档，返回该块原文。 */
function findRequirementDoc(projectPath: string, taskId: string): string | undefined {
  const docsDir = join(projectPath, "documents");
  if (!existsSync(docsDir)) return undefined;
  let files: string[] = [];
  try {
    files = readdirSync(docsDir, { recursive: true })
      .map(String)
      .filter((f) => f.endsWith(".md") && !/(^|[/\\])adr([/\\]|$)/.test(f));
  } catch {
    return undefined;
  }
  for (const f of files) {
    const text = readTextSafe(join(docsDir, f));
    if (!text) continue;
    try {
      const hit = parseRequirementBlocks(text).find((b) => b.id === taskId);
      if (hit) return hit.text;
    } catch {
      /* 单个文件解析失败不阻塞审核 */
    }
  }
  return undefined;
}

function collectReviewBasis(projectPath: string, task: Task): ReviewBasis {
  const basis: ReviewBasis = { sources: [] };

  // ① 硬性约束文档正文（违反即驳回，优先级最高）。
  const config = loadProjectConfig(projectPath);
  if (config?.constraintsPath) {
    const raw = readTextSafe(join(projectPath, config.constraintsPath));
    if (raw?.trim()) {
      const t = truncate(raw, BASIS_LIMITS.constraints);
      basis.constraintsDoc = t.text;
      basis.constraintsPath = config.constraintsPath;
      basis.sources.push(
        `硬性约束文档 ${config.constraintsPath}${t.truncated ? `（截断至 ${BASIS_LIMITS.constraints} 字符）` : ""}`,
      );
    }
  }

  // ② 需求原文：documents/ 下 [taskId] 需求块。
  const req = findRequirementDoc(projectPath, task.id);
  if (req) {
    const t = truncate(req, BASIS_LIMITS.requirement);
    basis.requirementDoc = t.text;
    basis.sources.push(
      `需求原文 [${task.id}] 块${t.truncated ? `（截断至 ${BASIS_LIMITS.requirement} 字符）` : ""}`,
    );
  }

  // ③ 技术规格。
  if (task.technicalSpec?.trim()) {
    const t = truncate(task.technicalSpec, BASIS_LIMITS.spec);
    basis.technicalSpec = t.text;
    basis.sources.push(
      `技术规格（Task.technicalSpec）${t.truncated ? `（截断至 ${BASIS_LIMITS.spec} 字符）` : ""}`,
    );
  }

  return basis;
}

// ── 判定规则的代码级校验（不依赖模型自觉；见 ADR-008 修订节 §3） ───────────

/** 空 diff 不放行：强制 changes_requested 并附 error 条目。 */
function enforceNonEmptyDiff(parsed: PrReviewDecision, diffEmpty: boolean): void {
  if (!diffEmpty || parsed.decision !== "approved") return;
  parsed.decision = "changes_requested";
  parsed.issues.push({
    file: "(diff)",
    line: 0,
    severity: "error",
    message: "PR diff 为空，无法核对任何代码改动，禁止盲审放行；请人工检查分支/提交是否遗漏。",
  });
}

/** decision/issues 耦合：approved 但存在 error 级问题 → 强制降级。 */
function enforceDecisionIssueCoupling(parsed: PrReviewDecision): void {
  if (parsed.decision !== "approved") return;
  if (parsed.issues.some((i) => i.severity === "error")) {
    parsed.decision = "changes_requested";
  }
}

/** issues 可执行性：缺 file 的 error 降 warning（issues 直接喂 buildFixPrompt）。 */
function sanitizeIssues(issues: PrReviewIssueSpec[]): void {
  for (const i of issues) {
    if (!i.file?.trim() && i.severity === "error") i.severity = "warning";
  }
}

export class PrReviewerAgent extends BaseAgent {
  constructor() {
    super("PrReviewerAgent");
  }

  async run(...args: unknown[]): Promise<PrReviewResult> {
    return this.review(args[0] as PrReviewOptions);
  }

  async review(opts: PrReviewOptions): Promise<PrReviewResult> {
    loadConfigSafe();
    const projectPath = resolve(opts.projectPath);
    const sm = new StateManager(pipelinesDirPath(projectPath));
    const active = latestActivePipeline(sm.list().filter((s) => s.projectPath === projectPath));
    if (!active) {
      return { ok: false, taskId: opts.taskId, message: "没有进行中的流水线状态" };
    }
    const pipelineId = active.pipelineId;
    const initial = sm.load(pipelineId).tasks.find((t) => t.id === opts.taskId);
    if (!initial) {
      return { ok: false, taskId: opts.taskId, message: `任务不存在: ${opts.taskId}` };
    }
    if (initial.status !== "PR_REVIEWING" && initial.status !== "PR_SUBMITTED") {
      return {
        ok: false,
        taskId: opts.taskId,
        message: `任务状态 ${initial.status} 不在审核窗口（期望 PR_SUBMITTED/PR_REVIEWING）`,
      };
    }

    // 1) 准备本地报告目录 + 写 .gitignore（与 .ai/wt/ 同理，不污染功能分支）。
    ensurePrReviewsGitignore(projectPath);
    const round = (initial.reviewAttempts ?? 0) > 0 ? (initial.reviewAttempts as number) : 1;

    // 2) 取 diff：优先 PR 远端 diff（审核者视角），失败回退本地 git diff。
    const cfg = getConfig();
    const remoteUrl = gitRemoteUrl(projectPath);
    const provider: PrReviewProvider | null = remoteUrl
      ? createPrReviewProvider(remoteUrl, cfg)
      : null;
    let diff = "";
    let diffSource = "local";
    const prNumber = initial.prUrl ? parsePrNumber(initial.prUrl) : null;
    if (provider && prNumber) {
      const d = await provider.getPrDiff(prNumber);
      if (d.ok && d.diff) {
        diff = d.diff;
        diffSource = `remote PR #${prNumber}`;
      } else {
        this.logger.warn(`取 PR diff 失败（${d.error ?? "未知"}），回退本地 diff`);
      }
    }
    if (!diff) {
      const main = resolveMainBranch(projectPath);
      const branch = initial.branch ?? `feature/${initial.id}`;
      diff = gitDiff(projectPath, main, branch);
      diffSource = `local git diff ${main}..${branch}`;
    }
    if (!diff.trim()) {
      this.logger.warn("diff 为空，审核将基于任务规格与仓库现状（可能给出无意义结论）");
    }

    // 3) 上一轮报告（重审时带入）：优先本地镜像，否则退回状态里存的 reviewComments。
    const priorReport =
      readLatestPrReview(projectPath, initial.id) ?? initial.reviewComments;

    // 4) 组装 prompt（分层：角色 → 审核依据（约束/需求/规格/约定）→ 范围 → 判定规则 → 输出协议）。
    const basis = collectReviewBasis(projectPath, initial);
    const prompt = `${PR_REVIEWER_SYSTEM_PROMPT}\n\n` + buildPrReviewPrompt({
      diff: diff.slice(0, 120_000), // 控制上下文规模，超长 diff 截断
      taskSpec: `${initial.id}: ${initial.description}`,
      technicalSpec: basis.technicalSpec,
      constraintsDoc: basis.constraintsDoc,
      constraintsPath: basis.constraintsPath,
      requirementDoc: basis.requirementDoc,
      priorReview: priorReport,
      projectConfig: JSON.stringify(loadProjectConfigView(projectPath) ?? {}, null, 2),
      projectContext: loadProjectContext(projectPath) ?? undefined,
    });

    // 5) 调起 codex（与 claude 独立）；OPENAI_* 已由 loadConfig 注入（复用 DEEPSEEK_*）。
    const model = process.env.DEEPSEEK_MODEL ?? cfg.model;
    this.logger.info(
      `codex 审核启动：task=${initial.id} round=${round} model=${model} diff=${diffSource}（超时 25min）`,
    );
    const codexOut = join(tmpdir(), `opc-prreview-${safeId(initial.id)}-${Date.now()}.json`);
    let raw = "";
    let codexErr = "";
    try {
      raw = await this.runCodex({
        prompt,
        model,
        projectPath,
        outFile: codexOut,
      });
    } catch (err) {
      codexErr = err instanceof Error ? err.message : String(err);
    }

    // 6) 解析结论 + 判定规则校验（代码级确定性，见 ADR-008 修订节 §3）。
    const parsed = raw ? await this.parseJSON<PrReviewDecision>(raw) : null;
    if (!parsed || (parsed.decision !== "approved" && parsed.decision !== "changes_requested")) {
      // 崩溃/解析失败：回退到 PR_SUBMITTED 让下一轮重审（最终由 REVIEW_MAX_ATTEMPTS 升 BLOCKED）。
      const reason = codexErr || "codex 输出无法解析为合法 JSON 结论";
      sm.updateTask(pipelineId, initial.id, {
        status: "PR_SUBMITTED",
        reviewStatus: "pending",
        errorLog: `审核失败：${reason.slice(0, 300)}`,
      });
      const msg = `${initial.id} 审核失败（${reason.slice(0, 200)}），已回退待重试`;
      this.logger.error(msg);
      await this.notify(projectPath, initial.id, false, msg);
      return { ok: false, taskId: initial.id, message: msg };
    }

    // 判定硬规则（顺序敏感：先处理空 diff，再校验 decision/issues 耦合与可执行性）。
    enforceNonEmptyDiff(parsed, !diff.trim());
    enforceDecisionIssueCoupling(parsed);
    sanitizeIssues(parsed.issues);

    // 7) 落盘本地报告（权威输入 + 人工复核）。文件名带轮次 <id>-r<N>.md。
    const reportPath = join(prReviewsDir(projectPath), `${safeId(initial.id)}-r${round}.md`);
    const reportText = renderReport(initial.id, round, parsed, diffSource, basis.sources);
    writeFileSync(reportPath, reportText, "utf-8");

    // 8) 可选：回写 PR 评论。
    if (opts.post && provider && prNumber) {
      const r = await provider.postPrComment(prNumber, reportText);
      if (!r.ok) this.logger.warn(`回写 PR 评论失败：${r.error ?? "未知"}`);
    }

    // 9) 回写任务状态（未通过验收点并入 reviewComments，供重做轮定向修复）。
    const approved = parsed.decision === "approved";
    sm.updateTask(pipelineId, initial.id, {
      status: approved ? "PR_APPROVED" : "PR_REJECTED",
      reviewStatus: approved ? "approved" : "changes_requested",
      reviewComments: compact(parsed.summary, parsed.issues, parsed.requirementChecklist),
      reviewReportPath: reportPath,
      errorLog: "",
    });

    // 10) 可选：审核通过且显式要求时归并 PR（写主分支，高风险，默认关闭）。
    let mergeMsg = "";
    if (approved && opts.merge) {
      try {
        const { ReviewerAgent } = await import("./reviewer.agent.ts");
        const m = new ReviewerAgent().mergePr(projectPath, initial, "origin", opts.local ?? false);
        mergeMsg = m.ok ? `；已归并：${m.message}` : `；归并失败：${m.message}`;
      } catch (err) {
        mergeMsg = `；归并异常：${err instanceof Error ? err.message : String(err)}`;
      }
    }

    const msg = `${initial.id} 审核${approved ? "通过（PR_APPROVED）" : "驳回（PR_REJECTED）"}` +
      `，共 ${parsed.issues.length} 条意见（轮次 ${round}）${mergeMsg}`;
    this.logger.info(msg);
    await this.notify(projectPath, initial.id, approved, msg);
    return {
      ok: true,
      taskId: initial.id,
      message: msg,
      decision: parsed.decision,
    };
  }

  /** 异步 spawn `codex exec`，返回其「最后一条消息」文件的内容（即模型结论 JSON）。 */
  private runCodex(opts: {
    prompt: string;
    model: string;
    projectPath: string;
    outFile: string;
  }): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      const child = spawn(
        "codex",
        [
          "exec",
          "--skip-git-repo-check",
          "--ephemeral",
          "-s", "read-only",
          "-m", opts.model,
          "-o", opts.outFile,
          "-C", opts.projectPath,
          "-", // 从 stdin 读取 prompt（避免超长 diff 撑爆 argv）
        ],
        { cwd: opts.projectPath },
      );
      let stderr = "";
      child.stdin?.on("error", () => {});
      try {
        child.stdin?.write(opts.prompt);
        child.stdin?.end();
      } catch {
        /* 管道中断由 close 处理 */
      }
      child.stderr?.on("data", (d: Buffer | string) => {
        stderr += d.toString();
      });
      const timer = setTimeout(() => {
        child.kill("SIGTERM");
        reject(new Error("codex 审核超时（25min）被终止"));
      }, CODEX_TIMEOUT_MS);
      child.on("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
      child.on("close", () => {
        clearTimeout(timer);
        // codex 把结论写入 -o 指定的文件；stdin 关闭后即便 exit!=0 也优先读该文件。
        try {
          if (existsSync(opts.outFile)) {
            resolve(readFileSync(opts.outFile, "utf-8"));
            return;
          }
        } catch {
          /* fallthrough */
        }
        reject(new Error(`codex 未产出结论文件（stderr: ${stderr.slice(0, 300)}）`));
      });
    });
  }

  private async notify(projectPath: string, taskId: string, approved: boolean, message: string): Promise<void> {
    try {
      const tag = buildTag(basename(resolve(projectPath)), "审核员");
      const title = `${tag} ${taskId} ${approved ? "审核通过" : "审核驳回/异常"}`;
      await sendFeishu(title, message, `pr-review:${taskId}:${approved ? "approved" : "rejected"}`);
    } catch {
      /* 通知失败不影响主流程 */
    }
  }
}

// ── 小工具 ───────────────────────────────────────────────────────────────

function loadConfigSafe(): void {
  // 触发 env 注入（OPENAI_* ← DEEPSEEK_*），确保 codex 拿到正确鉴权。
  getConfig();
}

function compact(
  summary: string,
  issues: PrReviewIssueSpec[],
  checklist?: PrReviewDecision["requirementChecklist"],
): string {
  const head = summary ? `摘要：${summary}\n` : "";
  const body = issues.length
    ? issues
        .map((i) => `- [${i.severity}] ${i.file}:${i.line} ${i.message}`)
        .join("\n")
    : "- 无具体问题";
  const failed = (checklist ?? []).filter((c) => !c.pass);
  const tail = failed.length
    ? `\n验收点未通过（须逐项修复）：\n${failed
        .map((c) => `- ${c.criterion}${c.note ? `（${c.note}）` : ""}`)
        .join("\n")}`
    : "";
  return `${head}${body}${tail}`;
}

function renderReport(
  taskId: string,
  round: number,
  parsed: PrReviewDecision,
  diffSource: string,
  basisSources: string[],
): string {
  const lines: string[] = [];
  lines.push(`# PR 审核报告 — ${taskId} (第 ${round} 轮)`);
  lines.push("");
  lines.push(`- 结论：**${parsed.decision === "approved" ? "通过（APPROVED）" : "驳回（CHANGES_REQUESTED）"}**`);
  lines.push(`- diff 来源：${diffSource}`);
  lines.push(`- 生成时间：${new Date().toISOString()}`);
  lines.push("");
  lines.push(`## 审核依据（本次注入的文档与截断情况）`);
  lines.push("");
  if (basisSources.length === 0) {
    lines.push("无（仅 diff 与任务描述；判定缺乏文档依据，人工复核时请注意）。");
  } else {
    for (const s of basisSources) lines.push(`- ${s}`);
  }
  lines.push("");
  lines.push(`## 整体评价`);
  lines.push("");
  lines.push(parsed.summary || "（无）");
  lines.push("");
  const checklist = parsed.requirementChecklist ?? [];
  if (checklist.length > 0) {
    lines.push(`## 验收点核对（${checklist.filter((c) => !c.pass).length}/${checklist.length} 未通过）`);
    lines.push("");
    lines.push("| 结果 | 验收点 | 说明 |");
    lines.push("| --- | --- | --- |");
    for (const c of checklist) {
      lines.push(`| ${c.pass ? "通过" : "未通过"} | ${c.criterion.replace(/\n/g, " ")} | ${(c.note ?? "").replace(/\n/g, " ")} |`);
    }
    lines.push("");
  }
  lines.push(`## 问题清单（${parsed.issues.length} 条）`);
  lines.push("");
  if (parsed.issues.length === 0) {
    lines.push("无具体问题。");
  } else {
    lines.push("| 严重度 | 文件 | 行 | 描述 |");
    lines.push("| --- | --- | --- | --- |");
    for (const i of parsed.issues) {
      const sev = i.severity || "info";
      const line = Number.isFinite(i.line) ? i.line : 0;
      lines.push(`| ${sev} | ${i.file} | ${line} | ${i.message.replace(/\n/g, " ") } |`);
    }
  }
  lines.push("");
  lines.push(`## 原始结论（JSON）`);
  lines.push("");
  lines.push("```json");
  lines.push(JSON.stringify(parsed, null, 2));
  lines.push("```");
  lines.push("");
  return lines.join("\n");
}
