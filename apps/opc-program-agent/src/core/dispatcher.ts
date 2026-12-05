/**
 * 派发器（dev 命令的执行体）：**派发，而不是抢**。
 *
 * 一次运行的职责，做完即退出：
 * 1. 统计当前仍存活的执行/审核进程，算出空闲名额 `N - 存活`；
 * 2. 按优先级挑选任务并 spawn 独立进程、登记租约：
 *    - 已提 PR（PR_SUBMITTED）→ spawn `pr-review`（codex 审核）；
 *    - 开发侧可派发（TODO / 执行器死掉的 ASSIGNED·DEVELOPING·SELF_TESTED·PR_REVIEWING / DEV_ERROR /
 *      PR_REJECTED 未超上限）→ spawn `dev-worker`；
 *    - PR_REJECTED 且驳回超上限 → 直接标 BLOCKED 交人工；
 * 3. 打印派发清单后结束，**不等待** worker 完成（完成/异常由巡检员汇报）。
 *
 * 审核驳回的任务会再次进入开发派发（带上一轮报告重做），形成「开发→提PR→审核→(驳回重做)→
 * 再审核…→确认」循环，直到 PR 通过审核或驳回超上限。
 *
 * 可派发判定与硬/软错误分类见 ./task-filter.ts；worktree 目录规则见 ./worktree.ts。
 */

import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { hostname } from "node:os";

import { StateManager, latestActivePipeline, isTaskComplete, REVIEW_MAX_ATTEMPTS, type PipelineState, type Task } from "./state-manager.ts";
import { pipelinesDirPath } from "../memory/project-config.ts";
import { taskMatchesFilter, isHardError } from "./task-filter.ts";
import { worktreeDirFor } from "./worktree.ts";
import { createLogger } from "../utils/logger.ts";
import { getConfig } from "../config.ts";
import { sendFeishu, buildTag } from "../utils/notify.ts";

/** opc_agent 安装根（src/core/dispatcher.ts 的上两级）——用于 spawn 自身。 */
const AGENT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** 心跳超过该毫秒数视为停滞（用于判定「owner 还活着但已卡住」）。 */
const STALL_MS = 10 * 60 * 1000;

export interface DispatchOptions {
  projectPath: string;
  /** --local：不拉取/推送远程。 */
  local?: boolean;
  /** --task 选择器。 */
  taskFilter?: string;
  /** 可用并行进程数 N（--concurrency），默认 1。 */
  concurrency?: number;
}

export interface DispatchResult {
  ok: boolean;
  message: string;
  dispatched: string[];
  /** 命中硬错误、已标 BLOCKED 的任务（需人工处理）。 */
  blocked: string[];
}

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** 任务是否还被一个活着的 worker 占用（含停滞判定：活着但心跳超龄也算占用，不重复派）。 */
export function isOwned(task: Task): boolean {
  const o = task.owner;
  if (!o || !o.pid) return false;
  if (!isPidAlive(o.pid)) return false;
  return true;
}

export function isStalled(task: Task): boolean {
  const o = task.owner;
  if (!o || !isPidAlive(o.pid)) return false;
  const hb = Date.parse(o.heartbeatAt || o.startedAt || "");
  return Number.isFinite(hb) && Date.now() - hb > STALL_MS;
}

/**
 * 可派发判定（派发语义：不抢活的任务，只认领空闲的）。
 * 注意：仅判定「开发侧」可派发；已提 PR 的任务由 `runDispatch` 单独走审核派发分支。
 * - BLOCKED（硬错误）永不可派，需 scripts/todo.ts --reset 人工处理；
 * - TODO 且依赖全完成；
 * - ASSIGNED/DEVELOPING/SELF_TESTED/PR_REVIEWING 但 owner 进程已死、且非硬错误 → 可重派；
 * - DEV_ERROR（编码软失败）非硬错 → 可重派；
 * - PR_REJECTED（审核驳回）且驳回未超上限 → 可重派开发重做；超上限由 runDispatch 直接 BLOCKED；
 * - PR_SUBMITTED / PR_APPROVED 不在开发侧派发（分别交给审核派发 / 视为完成）。
 */
export function isDispatchableDev(task: Task, completed: Set<string>): boolean {
  if (task.status === "BLOCKED") return false;
  switch (task.status) {
    case "TODO":
      return task.dependencies.every((d) => completed.has(d));
    case "ASSIGNED":
    case "DEVELOPING":
    case "SELF_TESTED":
    case "PR_REVIEWING":
      // 已派发但 owner 进程已死（非硬错）→ 可重派
      return !isOwned(task) && !isHardError(task.errorLog);
    case "DEV_ERROR":
      return !isHardError(task.errorLog);
    case "PR_REJECTED":
      return !isHardError(task.errorLog) && (task.reviewAttempts ?? 0) < REVIEW_MAX_ATTEMPTS;
    default:
      return false; // PR_SUBMITTED / PR_APPROVED 不在此派发
  }
}

/** 派发短锁：避免两个派发器并发派同一批任务（真正的一致性靠 isOwned 租约）。 */
function acquireLock(projectPath: string): boolean {
  const lockPath = join(pipelinesDirPath(projectPath), ".dispatch.lock");
  if (existsSync(lockPath)) {
    const raw = readFileSync(lockPath, "utf-8").trim();
    const pid = Number(raw);
    if (Number.isFinite(pid) && pid > 0) {
      if (isPidAlive(pid)) return false;
    }
  }
  writeFileSync(lockPath, String(process.pid));
  return true;
}

function releaseLock(projectPath: string): void {
  try {
    rmSync(join(pipelinesDirPath(projectPath), ".dispatch.lock"), { force: true });
  } catch {
    /* ignore */
  }
}

function spawnWorker(projectPath: string, taskId: string, local: boolean): number | null {
  const logPath = `${worktreeDirFor(projectPath, taskId)}.log`;
  let fd: number;
  try {
    // .ai/wt/ 目录此时可能还不存在（worktree 由 worker 创建），日志要先建目录。
    mkdirSync(dirname(logPath), { recursive: true });
    fd = openSync(logPath, "a");
  } catch {
    return null;
  }
  const args = ["tsx", join(AGENT_ROOT, "src", "index.ts"), "dev-worker", projectPath, "--task", taskId];
  if (local) args.push("--local");
  const child = spawn("npx", args, {
    cwd: AGENT_ROOT,
    detached: true,
    stdio: ["ignore", fd, fd],
  });
  child.unref();
  return child.pid ?? null;
}

/** 派发审核进程：spawn 独立的 pr-review 进程（用 codex 审核已提交的 PR）。 */
function spawnReviewer(projectPath: string, taskId: string, local: boolean): number | null {
  const logPath = `${worktreeDirFor(projectPath, taskId)}.review.log`;
  let fd: number;
  try {
    mkdirSync(dirname(logPath), { recursive: true });
    fd = openSync(logPath, "a");
  } catch {
    return null;
  }
  const args = ["tsx", join(AGENT_ROOT, "src", "index.ts"), "pr-review", projectPath, "--task", taskId];
  if (local) args.push("--local");
  const child = spawn("npx", args, {
    cwd: AGENT_ROOT,
    detached: true,
    stdio: ["ignore", fd, fd],
  });
  child.unref();
  return child.pid ?? null;
}

export async function runDispatch(opts: DispatchOptions): Promise<DispatchResult> {
  const logger = createLogger({ level: getConfig().logLevel }).child("Dispatcher");
  const sm = new StateManager(pipelinesDirPath(opts.projectPath));
  const active = latestActivePipeline(
    sm.list().filter((s) => s.projectPath === opts.projectPath),
  );
  if (!active) {
    const tag = buildTag(basename(resolve(opts.projectPath)), "派发器");
    await sendFeishu(
      `${tag} 未进行中流水线`,
      "没有进行中的流水线状态，请先运行 opc-agent create/init",
      `dispatch:${opts.projectPath}:nopipeline`,
    );
    return {
      ok: false,
      message: "没有进行中的流水线状态，请先运行 opc-agent create/init",
      dispatched: [],
      blocked: [],
    };
  }
  const pipelineId = active.pipelineId;

  if (!acquireLock(opts.projectPath)) {
    const tag = buildTag(basename(resolve(opts.projectPath)), "派发器");
    await sendFeishu(
      `${tag} 派发跳过`,
      "已有派发器在运行（.ai/pipelines/.dispatch.lock），本次不派发",
      `dispatch:${opts.projectPath}:locked`,
    );
    return {
      ok: false,
      message: "已有派发器在运行（.ai/pipelines/.dispatch.lock），本次不派发",
      dispatched: [],
      blocked: [],
    };
  }

  const blocked: string[] = [];

  try {
    // ── 统计存活执行/审核进程，算空闲名额 ──────────────────────────────
    const state1 = sm.load(pipelineId);
    const alive = state1.tasks.filter(
      (t) =>
        (t.status === "ASSIGNED" || t.status === "DEVELOPING" || t.status === "PR_REVIEWING") &&
        isOwned(t),
    ).length;
    const n = Math.max(1, opts.concurrency ?? 1);
    const slots = Math.max(0, n - alive);

    // ── 0) 预审：驳回超上限（REVIEW_MAX_ATTEMPTS）直接标 BLOCKED 交人工。
    // 注意：isDispatchableDev 已将超上限的 PR_REJECTED 排除在派发候选之外，
    // 若不在此独立扫描提升，它们会永久卡在 PR_REJECTED 形成静默死锁。
    for (const t of state1.tasks) {
      if (t.status === "PR_REJECTED" && (t.reviewAttempts ?? 0) >= REVIEW_MAX_ATTEMPTS) {
        sm.updateTask(pipelineId, t.id, {
          status: "BLOCKED",
          reviewStatus: undefined,
          errorLog: "审查驳回次数超限",
        });
        blocked.push(t.id);
        logger.warn(`${t.id} 驳回超上限（${REVIEW_MAX_ATTEMPTS}），已标 BLOCKED 待人工`);
      }
    }

    // ── 3) 挑选可派发任务 ─────────────────────────────────────────────
    // 优先级：先收口进行中的（已提 PR 待审核 + 已驳回待重做），再派新开发任务。
    const completed = new Set(
      state1.tasks.filter((t) => isTaskComplete(t.status)).map((t) => t.id),
    );
    const reviewCandidates = state1.tasks.filter(
      (t) => t.status === "PR_SUBMITTED" && !isOwned(t) && taskMatchesFilter(t, opts.taskFilter),
    );
    const devCandidates = state1.tasks.filter(
      (t) => isDispatchableDev(t, completed) && taskMatchesFilter(t, opts.taskFilter),
    );
    const candidates = [...reviewCandidates, ...devCandidates].slice(0, slots);

    // ── 4) 派发并登记租约 ─────────────────────────────────────────────
    const dispatched: string[] = [];
    const nowIso = new Date().toISOString();
    for (const task of candidates) {
      const isReview = task.status === "PR_SUBMITTED";
      const pid = isReview
        ? spawnReviewer(opts.projectPath, task.id, opts.local ?? false)
        : spawnWorker(opts.projectPath, task.id, opts.local ?? false);
      if (!pid) {
        logger.error(`task ${task.id} 派发失败：无法打开日志或启动进程`);
        continue;
      }
      const dir = worktreeDirFor(opts.projectPath, task.id);
      // 重派已有进度的任务时必须保住 sessionId 与同一 workDir——Claude 会话按 cwd 归档，
      // 两者任一变化都会让上一轮会话失效（表现为每轮从零开始）。此处**不动** sessionId。
      const willResume = Boolean(task.sessionId && task.workDir === dir);
      if (isReview) {
        sm.updateTask(pipelineId, task.id, {
          status: "PR_REVIEWING",
          assignedAgent: "PrReviewerAgent",
          reviewStatus: "pending",
          reviewAttempts: (task.reviewAttempts ?? 0) + 1,
          errorLog: "",
          owner: { pid, host: hostname(), startedAt: nowIso, heartbeatAt: nowIso },
        });
      } else {
        sm.updateTask(pipelineId, task.id, {
          status: "ASSIGNED",
          assignedAgent: "DeveloperAgent",
          branch: task.branch ?? `feature/${task.id}`,
          workDir: dir,
          errorLog: "",
          // 驳回重做轮保住 reviewStatus=changes_requested，让 worker 带上一轮报告修复。
          reviewStatus: task.status === "PR_REJECTED" ? "changes_requested" : task.reviewStatus,
          owner: { pid, host: hostname(), startedAt: nowIso, heartbeatAt: nowIso },
        });
      }
      dispatched.push(task.id);
      logger.info(
        `dispatched ${task.id} → ${isReview ? "pr-reviewer" : "worker"} pid=${pid}${willResume ? "（续接 session）" : ""}`,
      );
    }

    const msg = dispatched.length
      ? `已派发 ${dispatched.length} 个任务：${dispatched.join(", ")}（并行上限 ${n}，存活 ${alive}）`
      : `无可派发任务（并行上限 ${n}，存活 ${alive}）`;
    logger.info(msg);
    const tag = buildTag(basename(resolve(opts.projectPath)), "派发器");
    await sendFeishu(
      `${tag} ${dispatched.length ? "已派发" : "派发完成"}`,
      msg,
      `dispatch:${opts.projectPath}:${dispatched.join(",")}`,
    );
    return { ok: true, message: msg, dispatched, blocked };
  } finally {
    releaseLock(opts.projectPath);
  }
}

/** 供巡检员/CI 复用：列出当前流水线里需要关注的任务（异常或停滞）。 */
export function collectAttention(state: PipelineState): { id: string; reason: string }[] {
  const out: { id: string; reason: string }[] = [];
  for (const t of state.tasks) {
    if (t.status === "BLOCKED") out.push({ id: t.id, reason: "异常，需人工处理" });
    else if (isStalled(t)) out.push({ id: t.id, reason: "停滞：进程存活但心跳超龄" });
    else if (
      (t.status === "ASSIGNED" || t.status === "DEVELOPING" || t.status === "PR_REVIEWING") &&
      t.owner &&
      !isPidAlive(t.owner.pid)
    ) {
      out.push({ id: t.id, reason: "执行进程已退出" });
    }
  }
  return out;
}
