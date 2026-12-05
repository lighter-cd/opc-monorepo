/**
 * 任务选择器与错误分类 —— 派发器、巡检员、编排器共用的判定规则。
 * 放在独立模块是为了避免 dispatcher ↔ orchestrator 循环依赖，
 * 并让「什么任务可派发」这一规则只有一处定义。
 */

import type { Task, TaskStatus } from "./state-manager.ts";

/** 任务状态关键字（用于 --task 状态选择器）。 */
export const TASK_STATUS_KW: readonly TaskStatus[] = [
  "TODO",
  "ASSIGNED",
  "DEVELOPING",
  "DEV_ERROR",
  "SELF_TESTED",
  "PR_SUBMITTED",
  "PR_REVIEWING",
  "PR_REJECTED",
  "PR_APPROVED",
  "BLOCKED",
];

/** 任务是否匹配 --task 选择器：逗号/空格分隔多项（OR）；每项为精确 id、id 前缀或状态关键字。 */
export function taskMatchesFilter(task: Task, filter: string | undefined): boolean {
  if (!filter || !filter.trim()) return true;
  const selectors = filter.split(/[,\s]+/).map((s) => s.trim()).filter(Boolean);
  return selectors.some((sel) => {
    const up = sel.toUpperCase();
    if ((TASK_STATUS_KW as readonly string[]).includes(up)) {
      return task.status === (up as TaskStatus);
    }
    return task.id === sel || task.id.startsWith(sel);
  });
}

/**
 * 硬错误标记：命中即视为「无法自行解决」，标 BLOCKED 交人工处理，不再自动重派。
 * 与之相对，轮数耗尽（error_max_turns）、瞬时执行错误、无明细错误都属于软错误，可无条件重派。
 */
const HARD_ERROR_PATTERNS: readonly string[] = [
  "worktree 创建失败",
  "error_max_budget_usd",
  "半成品提交失败",
  "PR 归并失败",
  "审查驳回次数超限",
  "Permission denied (publickey)",
  "Authentication failed",
  "CONFLICT",
];

export function isHardError(errorLog: string | undefined, errorSubtype?: string): boolean {
  if (errorSubtype === "error_max_budget_usd" || errorSubtype === "worktree_failed") return true;
  if (!errorLog) return false;
  return HARD_ERROR_PATTERNS.some((p) => errorLog.includes(p));
}
