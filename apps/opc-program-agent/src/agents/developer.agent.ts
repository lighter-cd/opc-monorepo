/**
 * DeveloperAgent — Phase 2: implement a single task.
 *
 * 工作在一个**独立的 git worktree**（而非共享主仓库工作树）上：为每个任务 `git worktree add`
 * 出一个隔离目录 + `feature/<taskId>` 分支，SDK 在该目录下写码，实现/自测/提交后**仅把自有分支
 * push 到 origin**（`gitPush`），绝不写入主分支，随后向主分支提 PR 交由 ReviewerAgent 审核与归并。
 *
 * 并发隔离（本仓库并行 dev 的关键）：多个 DeveloperAgent 由 Orchestrator 并发派发时，各自的
 * worktree 目录与分支互不影响，不再因「共享同一工作树 + 共享分支」而互相 `git checkout` / 文件互踩
 * （否则会撞 30 轮上限集体 DEV_ERROR）。只读上下文（config / RAG / project context）仍取自主仓库，
 * 只有代码写入与 git 操作落在 worktree，避免丢失未入库的 RAG 向量库。
 *
 * Git 职责边界（ADR-007）：用户预先准备好远程仓库与主分支（默认 master，master/main 均可）；
 * DeveloperAgent 只在自己分配到的分支上 fetch / 修改 / 提交 / 推送，不持有主分支写权限。
 */

import { BaseAgent } from "./base.agent.ts";
import { DEFAULT_AGENTS } from "../agent.ts";
import type { Task } from "../core/state-manager.ts";
import { loadProjectConfigView, loadProjectContext } from "../memory/project-config.ts";
import { queryMultiRag } from "../tools/rag.tool.ts";
import { gitAddAll, gitCommit, gitPush, gitStatus } from "../tools/git.tool.ts";
import {
  prepareTaskWorktree,
  syncContextDir,
} from "../core/worktree.ts";
import { runProjectTests } from "../tools/terminal.tool.ts";
import { existsSync, readdirSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildDevSystemPrompt,
  buildTaskPrompt,
  buildSelfTestPrompt,
  buildFixPrompt,
} from "../prompts/developer.prompts.ts";

/** opc_agent 安装根（src/agents/developer.agent.ts 的上两级）——推导技能源目录，不写死绝对路径。 */
const AGENT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

/**
 * 计算需要额外开放给 agent 的目录：`.claude/skills/*` 软链指向的项目外 vendor 技能目录
 * （Claude Code 默认只允许访问 cwd 之内，软链解析出去会被沙箱拒绝，导致技能不可用），
 * 以及主工作树未提交文件的影子目录。
 */
function additionalDirsFor(projectPath: string, ctxDir: string): string[] {
  const dirs = new Set<string>([ctxDir]);
  const skillsDir = join(projectPath, ".claude", "skills");
  try {
    for (const entry of readdirSync(skillsDir)) {
      const target = realpathSync(join(skillsDir, entry));
      dirs.add(target);
      // 一并放开父目录，便于列出同一技能集内的其它条目。
      dirs.add(dirname(target));
    }
  } catch {
    /* 项目没有 skills 目录时忽略 */
  }
  for (const p of [
    join(AGENT_ROOT, "vendor", "awesome_coding_skills", "skills_cn"),
    join(AGENT_ROOT, "vendor", "awesome_coding_skills", "skills_en"),
    join(AGENT_ROOT, "vendor", "awesome_coding_skills", "prompts"),
  ]) {
    if (existsSync(p)) dirs.add(p);
  }
  return [...dirs];
}

export interface DevResult {
  ok: boolean;
  taskId: string;
  branch: string;
  commit?: string;
  /** 本轮 worktree 目录（确定性路径，重跑复用）。 */
  workDir?: string;
  /** 本次会话 id，供下轮 resume 续接。 */
  sessionId?: string;
  /** 失败子类型（如 error_max_turns / error_max_budget_usd），用于硬/软错误分类。 */
  errorSubtype?: string;
  testOutput: string;
  errors: string[];
}

const DEV_TOOLS = ["Read", "Edit", "Grep", "Glob", "Bash"];

export class DeveloperAgent extends BaseAgent {
  constructor() {
    super("DeveloperAgent");
  }

  async run(...args: unknown[]): Promise<DevResult> {
    const projectPath = args[0] as string;
    const task = args[1] as Task;
    const reviewComments = args[2] as string | undefined;
    if (!projectPath || !task) {
      throw new Error("DeveloperAgent.run(projectPath, task) requires both arguments");
    }
    return this.develop(projectPath, task, reviewComments);
  }

  async develop(
    projectPath: string,
    task: Task,
    reviewComments?: string,
    /** --local 模式：仅本地提交于自有分支，不拉取/推送远程。 */
    local = false,
    /** 心跳回调（刷新任务租约），供巡检员判定存活/停滞。 */
    onHeartbeat?: () => void,
  ): Promise<DevResult> {
    const errors: string[] = [];
    const branch = `feature/${task.id}`;

    // 0. 取得本任务的**确定性** worktree（.ai/wt/<taskId>）。已存在且分支正确则直接复用，
    //    使出错/驳回后的重跑在同一目录继续，而不是每次新建、丢掉上轮进展。
    const workDir = prepareTaskWorktree(projectPath, task.id, local, errors);
    if (!workDir) {
      return {
        ok: false,
        taskId: task.id,
        branch,
        commit: undefined,
        testOutput: "",
        errorSubtype: "worktree_failed",
        errors,
      };
    }
    // 主工作树未提交的关键文件副本（只读参考），避免 agent 读到 HEAD 旧版。
    const ctxDir = syncContextDir(projectPath, task.id);
    const extraDirs = additionalDirsFor(projectPath, ctxDir);

    // 只读上下文（config / project context）指向本任务的 worktree（干净检出，不含主仓库被污染的
    // 未跟踪文件），使 agent 以 worktree 为「项目根」；RAG 向量库未入库、仅主仓库有，故 RAG 检索
    // 仍走 projectPath（见下方 queryMultiRag）。代码写入与 git 操作同样落在 workDir，worktree 即隔离边界。
    const config = loadProjectConfigView(workDir);

    try {
      // 1. RAG context for code location（多模块项目：跨模块搜索，路径带模块名前缀）。
      const ragResults = await queryMultiRag(
        projectPath,
        task.description,
        5,
      );
      const ragContext = ragResults
        .map((r) => `- [${r.chunk.type}] ${r.chunk.filePath || "(架构)"} (${r.chunk.role}): ${r.chunk.summary}`)
        .join("\n");

      // 2. Write code (or fix based on review comments). SDK cwd = workDir（隔离写码）。
      const systemPrompt = buildDevSystemPrompt(
        config?.activeSkillId,
        config ? JSON.stringify(config, null, 2) : "",
      );
      const prompt = reviewComments
        ? buildFixPrompt(task, reviewComments)
        : buildTaskPrompt(
            task,
            ragContext,
            config ? JSON.stringify(config, null, 2) : "",
            loadProjectContext(workDir) ?? undefined,
          );

      this.logger.info(
        `developing task ${task.id} on ${branch} (worktree ${workDir}${task.sessionId && task.workDir === workDir ? `, resume ${task.sessionId}` : ""})`,
      );
      const devRes = await this.query({
        prompt,
        systemPrompt,
        allowedTools: DEV_TOOLS,
        agents: {
          researcher: DEFAULT_AGENTS.researcher,
          executor: DEFAULT_AGENTS.executor,
        },
        // 自主编码 agent（Bash 本就自由执行），bypass 权限使其直接写盘不被逐次拒绝。
        permissionMode: "bypassPermissions",
        maxTurns: 120,
        cwd: workDir,
        // 续接：仅当目录与上次一致时才沿用会话（Claude 会话按 cwd 归档）。
        resume: task.workDir === workDir ? task.sessionId : undefined,
        // 放开 .claude/skills 软链指向的项目外目录，否则技能读不到。
        additionalDirectories: extraDirs,
        skills: "all",
        onHeartbeat,
      });
      if (!devRes.ok) {
        errors.push(...devRes.errors);
        // 诊断：把末轮文本与 subtype 也写入 errorLog，便于定位「跑满轮数却 0 产出」等问题
        // （轮数耗尽时 devRes.text 常为空，故改用 lastAssistantText）。
        errors.push(`[agent末轮状态] subtype=${devRes.subtype} turns=${devRes.numTurns}`);
        const tail = (devRes.lastAssistantText || devRes.text || "").trim().slice(-2000);
        if (tail) errors.push(`[agent末轮文本] ${tail}`);
        // 保底：把 worktree 内的半成品提交到 feature 分支（仅本地，不推送），使下一次重跑
        // 从该 WIP 提交续做（ADR-006 幂等 resume），避免「跑满轮数 → 全部产出被丢弃 →
        // 下次从零重做」永远差一口气。分支 ref 保留，由 prepareWorktree 复用。
        gitAddAll(workDir);
        const wip = gitCommit(
          workDir,
          `wip: ${task.description.slice(0, 80)} (${task.id}) [未完成，待续做]`,
        );
        if (wip.ok) {
          errors.push(`[wip] 已把半成品提交到 ${branch}，下一轮从该提交续做`);
        } else {
          errors.push(`[wip] 半成品提交失败（产出将丢失）: ${wip.error}`);
        }
        return {
          ok: false,
          taskId: task.id,
          branch,
          workDir,
          sessionId: devRes.sessionId,
          errorSubtype: devRes.subtype,
          testOutput: "",
          errors,
        };
      }

      // 3. Self-test（cwd = workDir，续接同一会话，agent 记得自己刚写了什么）。
      const testRes = await this.query({
        prompt: buildSelfTestPrompt(task),
        systemPrompt,
        allowedTools: DEV_TOOLS,
        agents: {
          executor: DEFAULT_AGENTS.executor,
        },
        permissionMode: "bypassPermissions",
        maxTurns: 40,
        cwd: workDir,
        resume: devRes.sessionId,
        additionalDirectories: extraDirs,
        skills: "all",
        onHeartbeat,
      });
      const testOutput = testRes.ok ? testRes.text : testRes.errors.join("\n");

      // 4. 提交（worktree 内）。注意：自主编码 agent 在 bypassPermissions 下可能已在会话内
      //    自行 `git commit`，此时工作树已是干净状态——本步 `gitCommit` 会因「无内容可提交」
      //    而失败，但这**不构成任务失败**，应跳过提交、继续推送。只有确有改动却提交失败
      //    （如 hook 拒绝）才记为错误。
      gitAddAll(workDir);
      const dirty = gitStatus(workDir).dirty;
      let commitErr: string | undefined;
      if (dirty) {
        const commit = gitCommit(workDir, `feat: ${task.description.slice(0, 100)} (${task.id})`);
        if (!commit.ok) {
          commitErr = commit.error;
          errors.push(`提交失败: ${commit.error}`);
        }
      } else {
        this.logger.info(`工作树已干净（agent 已在会话内自行提交），跳过冗余提交`);
      }

      // 5. 推送自有分支到远程（默认行为；不写主分支，归并由用户在平台审核后合并）。
      //    --local 模式跳过远程推送，仅保留本地 feature/<id> 提交。
      if (local) {
        this.logger.info(`local 模式：已在本地 ${branch} 提交，跳过远程推送`);
      } else {
        const push = gitPush(workDir, branch);
        if (!push.ok) this.logger.warn(`push ${branch} 失败: ${push.error}`);
      }

      return {
        ok: !commitErr,
        taskId: task.id,
        branch,
        commit: commitErr,
        workDir,
        sessionId: testRes.sessionId || devRes.sessionId,
        testOutput,
        errors,
      };
    } catch (err) {
      // SDK 流异常 / 未产出 result 等：转成失败结果交执行进程落状态，
      // 避免执行进程崩溃（那样租约无人回收、任务会一直卡在 ASSIGNED/DEVELOPING）。
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`开发过程异常: ${msg}`);
      return {
        ok: false,
        taskId: task.id,
        branch,
        workDir,
        errorSubtype: "exception",
        testOutput: "",
        errors,
      };
    }
    // 注意：**不再**在此删除 worktree。目录是确定性的（.ai/wt/<taskId>），需要保留到
    // 任务被审查通过为止——否则重跑/修复轮就得从零重做。删除由派发器在 approved/收尾时
    // 通过 removeTaskWorktree 执行。
  }
}
