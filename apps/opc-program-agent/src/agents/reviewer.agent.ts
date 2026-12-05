/**
 * ReviewerAgent — Phase 2: 独立审核 + 归并角色。
 *
 * 职责（ADR-007 职责分离）：
 *  - `review()`：对特性分支相对 base（默认主分支，master/main 均可、优先 master）的 diff 做审查，
 *    给出结构化问题清单与通过/驳回判定（只读，不写仓库）。
 *  - `mergePr()`：审查通过后，由本角色（而非 DeveloperAgent、也非 Orchestrator）执行 PR 归并——
 *    拉取、checkout 主分支（master/main）、将 `feature/<id>` 合并进主分支、推送 origin/<主分支>。
 *    即"另外的 agent 角色做审核和归并"，本角色持有主分支写权限，与 DeveloperAgent 严格分离。
 */

import { BaseAgent } from "./base.agent.ts";
import type { Task } from "../core/state-manager.ts";
import { loadProjectConfigView, loadProjectContext } from "../memory/project-config.ts";
import { gitDiff, gitFetch, gitMergeBase, gitPush, resolveMainBranch } from "../tools/git.tool.ts";
import {
  REVIEWER_SYSTEM_PROMPT,
  buildReviewPrompt,
} from "../prompts/reviewer.prompts.ts";
import { JSON_OUTPUT_INSTRUCTION } from "../prompts/system.prompts.ts";

export interface ReviewIssue {
  file: string;
  line: number;
  severity: "error" | "warning" | "info";
  message: string;
}

export interface ReviewResult {
  approved: boolean;
  taskId: string;
  summary: string;
  issues: ReviewIssue[];
}

interface ReviewJSON {
  approved?: boolean;
  summary?: string;
  issues?: ReviewIssue[];
}

export class ReviewerAgent extends BaseAgent {
  constructor() {
    super("ReviewerAgent");
  }

  async run(...args: unknown[]): Promise<ReviewResult> {
    const projectPath = args[0] as string;
    const task = args[1] as Task;
    const baseBranch = (args[2] as string | undefined) ?? resolveMainBranch(projectPath);
    if (!projectPath || !task) {
      throw new Error("ReviewerAgent.run(projectPath, task) requires both arguments");
    }
    return this.review(projectPath, task, baseBranch);
  }

  async review(
    projectPath: string,
    task: Task,
    baseBranch = resolveMainBranch(projectPath),
  ): Promise<ReviewResult> {
    const branch = task.branch ?? `feature/${task.id}`;
    this.logger.info(`reviewing ${branch} vs ${baseBranch}`);

    // 1. Diff between base and feature branch.
    const diff = gitDiff(projectPath, baseBranch, branch);
    if (!diff) {
      this.logger.warn("empty diff — nothing to review");
      return {
        approved: false,
        taskId: task.id,
        summary: "无法获取代码差异（diff 为空或分支不存在）。",
        issues: [],
      };
    }

    // 2. LLM review.
    // 聚合根视图：审查者看到合并后的全栈结构映射与约定。
    const config = loadProjectConfigView(projectPath);
    const prompt = buildReviewPrompt(
      diff.slice(0, 50_000), // cap diff size for context
      config ? JSON.stringify(config, null, 2) : "",
      `${task.id}: ${task.description}`,
      loadProjectContext(projectPath) ?? undefined,
    );
    const res = await this.query({
      prompt: `${prompt}\n\n${JSON_OUTPUT_INSTRUCTION}`,
      systemPrompt: REVIEWER_SYSTEM_PROMPT,
      allowedTools: ["Read", "Grep"],
      maxTurns: 10,
      cwd: projectPath,
    });

    if (!res.ok) {
      return {
        approved: false,
        taskId: task.id,
        summary: `审查会话失败: ${res.errors.join("; ")}`,
        issues: [],
      };
    }

    const parsed = await this.parseJSON<ReviewJSON>(res.text, prompt);
    if (!parsed) {
      return {
        approved: false,
        taskId: task.id,
        summary: "审查结果无法解析为 JSON，按不通过处理。",
        issues: [],
      };
    }

    const result: ReviewResult = {
      approved: parsed.approved ?? false,
      taskId: task.id,
      summary: parsed.summary ?? "",
      issues: parsed.issues ?? [],
    };
    this.logger.info(
      `review verdict: ${result.approved ? "APPROVED" : "CHANGES_REQUESTED"} (${result.issues.length} issues)`,
    );
    return result;
  }

  /**
   * 归并 PR：将特性分支合并进主分支（master/main，默认 master）并推送 origin/<主分支>。
   * 由本独立角色执行（DeveloperAgent 不持有主分支写权限，Orchestrator 也不再直接写主分支）。
   * 冲突或非快进失败时返回 ok:false，交由上层判为 changes_requested / DEV_ERROR 退回。
   */
  mergePr(
    projectPath: string,
    task: Task,
    remote = "origin",
    /** --local 模式：仅本地合并进主分支，不拉取/推送远程。 */
    local = false,
  ): { ok: boolean; message: string } {
    const branch = task.branch ?? `feature/${task.id}`;
    const target = resolveMainBranch(projectPath);
    if (!local) gitFetch(projectPath, remote);
    const merge = gitMergeBase(projectPath, branch, target);
    if (!merge.ok) {
      return {
        ok: false,
        message: `归并 ${branch} 失败（可能冲突，需人工处理）: ${merge.error}`,
      };
    }
    if (local) {
      return { ok: true, message: `${branch} 已在本地归并至 ${target}（--local 模式，未推送远程）` };
    }
    const push = gitPush(projectPath, target, remote);
    if (!push.ok) {
      return { ok: false, message: `推送 ${target} 失败: ${push.error}` };
    }
    return { ok: true, message: `${branch} 已归并至 ${target} 并推送 ${remote}/${target}` };
  }
}
