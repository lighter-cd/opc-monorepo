/**
 * Pipeline task state with JSON file persistence.
 * The orchestrator's single source of truth — survives crashes,
 * state can be resumed after restart.
 */

import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  existsSync,
  readdirSync,
} from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

/**
 * 任务状态机（三角色模型：派发器 / 执行器 dev-worker / 审核器 pr-reviewer / 巡检员）：
 *   TODO          待办（种子 / --reset 后）
 *   ASSIGNED      已分配（派发器 spawn 了执行/审核进程，租约已写）
 *   DEVELOPING    编码中（worker 进入 develop）
 *   DEV_ERROR     编码软失败（可重派；连续 3 次 → BLOCKED）
 *   SELF_TESTED   开发自测通过，待提 PR
 *   PR_SUBMITTED  已提 PR（PR 提出成功，待审核）
 *   PR_REVIEWING  审核中（派发器 spawn 了 pr-reviewer）
 *   PR_REJECTED   审核驳回（changes_requested，待重派执行器重做）
 *   PR_APPROVED   审核通过（可归并，新 DAG 完成态）
 *   BLOCKED       硬错误终态（worktree 创建失败 / 预算耗尽 / git 认证或冲突 /
 *                 审查驳回超上限），需人工介入（scripts/todo.ts --reset）后才可再次派发。
 */
export type TaskStatus =
  | "TODO"
  | "ASSIGNED"
  | "DEVELOPING"
  | "DEV_ERROR"
  | "SELF_TESTED"
  | "PR_SUBMITTED"
  | "PR_REVIEWING"
  | "PR_REJECTED"
  | "PR_APPROVED"
  | "BLOCKED";
export type ReviewStatus = "pending" | "approved" | "changes_requested";

/** 编码软失败重派上限：达到后升级为 BLOCKED（避免硬故障无限重派）。 */
export const MAX_DEV_ATTEMPTS = 3;
/** 审核驳回重派上限：达到后升级为 BLOCKED（避免驳回循环无限重派）。 */
export const REVIEW_MAX_ATTEMPTS = 5;

/** DAG「完成」语义：仅 PR 审核通过算完成，PR 已提但未审不算（防止父 PR 未过就开子任务）。 */
export function isTaskComplete(status: TaskStatus): boolean {
  return status === "PR_APPROVED";
}
export type PipelinePhase =
  | "init"
  | "plan"
  | "dev"
  | "review"
  | "ci"
  | "done"
  | "failed";

export interface Task {
  id: string;
  description: string;
  technicalSpec: string;
  dependencies: string[]; // task IDs this task depends on
  status: TaskStatus;
  assignedAgent?: string;
  branch?: string;
  prUrl?: string;
  reviewStatus?: ReviewStatus;
  /**
   * 最近一次审查驳回的意见（跨进程修复轮用）。派发器是短命进程、修复轮在独立 worker 里跑，
   * 意见必须落盘才能带到下一次执行。
   */
  reviewComments?: string;
  /** 编码软失败累计次数（达到 MAX_DEV_ATTEMPTS → 升级 BLOCKED）。 */
  devAttempts?: number;
  /** 审核轮次（达到 REVIEW_MAX_ATTEMPTS 仍驳回 → 升级 BLOCKED）。 */
  reviewAttempts?: number;
  /** 最近一次审核报告本地路径（.ai/pr-reviews/<taskId>-r<N>.md），重做轮以此为准。 */
  reviewReportPath?: string;
  errorLog?: string;
  /**
   * 执行本任务的工作进程租约。派发器写入 pid，worker 刷新 heartbeatAt；
   * 判定「已有执行者」的唯一依据（此前 assignedAgent 只写不读，无认领语义）。
   */
  owner?: {
    pid: number;
    host: string;
    startedAt: string;
    heartbeatAt: string;
  };
  /** 本任务确定性 worktree 目录（.ai/wt/<taskId>），重跑复用同一目录。 */
  workDir?: string;
  /** 续接用的 Claude session id（仅当 workDir 与当前一致时用于 resume）。 */
  sessionId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PipelineState {
  pipelineId: string;
  phase: PipelinePhase;
  projectPath: string;
  skillId?: string;
  requirement?: string; // 需求全文（兼容旧 schema）
  /** 需求 id 列表（唯一易读 slug，与对应 task.id 一致）——状态追踪的键。 */
  requirements?: string[];
  tasks: Task[];
  /**
   * 开发迭代轮次计数器：每跑一次 dev 循环（runDevReviewLoop）自增 1。
   * codegen / create 播种时为 0，首次 dev 后变为 1，用以统计"稳定迭代循环"进行到第几轮。
   */
  round?: number;
  costEstimate?: {
    tshirt: string;
    tokens: number;
    hours: number;
    costUsd: number;
  };
  createdAt: string;
  updatedAt: string;
}

function now(): string {
  return new Date().toISOString();
}

/**
 * 续跑目标：最近更新的活跃流水线（done / failed 视为终态不参与）。
 * Orchestrator.latestState 与 cli status 共用，避免两处判定漂移。
 */
export function latestActivePipeline(
  states: PipelineState[],
): PipelineState | undefined {
  return states
    .filter((s) => s.phase !== "done" && s.phase !== "failed")
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
}

export class StateManager {
  readonly stateDir: string;

  constructor(stateDir: string) {
    this.stateDir = stateDir;
  }

  private fileFor(pipelineId: string): string {
    return join(this.stateDir, `${pipelineId}.json`);
  }

  create(
    projectPath: string,
    skillId?: string,
    requirement?: string,
  ): PipelineState {
    const state: PipelineState = {
      pipelineId: randomUUID(),
      phase: skillId ? "init" : "plan",
      projectPath,
      skillId,
      requirement,
      tasks: [],
      round: 0,
      createdAt: now(),
      updatedAt: now(),
    };
    this.save(state);
    return state;
  }

  load(pipelineId: string): PipelineState {
    const file = this.fileFor(pipelineId);
    if (!existsSync(file)) {
      throw new Error(`Pipeline state not found: ${pipelineId}`);
    }
    return JSON.parse(readFileSync(file, "utf-8")) as PipelineState;
  }

  save(state: PipelineState): void {
    mkdirSync(this.stateDir, { recursive: true });
    state.updatedAt = now();
    writeFileSync(
      this.fileFor(state.pipelineId),
      JSON.stringify(state, null, 2),
    );
  }

  list(): PipelineState[] {
    if (!existsSync(this.stateDir)) return [];
    return readdirSync(this.stateDir)
      .filter((f) => f.endsWith(".json"))
      .map((f) => this.load(f.replace(/\.json$/, "")));
  }

  updateTask(
    pipelineId: string,
    taskId: string,
    patch: Partial<Task>,
  ): PipelineState {
    const state = this.load(pipelineId);
    const task = state.tasks.find((t) => t.id === taskId);
    if (!task) throw new Error(`Task not found: ${taskId}`);
    Object.assign(task, patch, { updatedAt: now() });
    this.save(state);
    return state;
  }

  updatePhase(pipelineId: string, phase: PipelinePhase): PipelineState {
    const state = this.load(pipelineId);
    state.phase = phase;
    this.save(state);
    return state;
  }

  /** Prepend a task (used for bug-fix tasks inserted at the head of the list). */
  unshiftTask(pipelineId: string, task: Task): PipelineState {
    const state = this.load(pipelineId);
    state.tasks.unshift(task);
    this.save(state);
    return state;
  }
}
