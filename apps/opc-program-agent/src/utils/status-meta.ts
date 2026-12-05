/**
 * 任务状态统一元数据：emoji + 短标签 + 图例说明。
 *
 * 供 scripts/todo.ts、src/utils/pipeline-md.ts、src/core/supervisor.ts 共用，
 * 保证三处状态显示一致；新增状态时只需在此一处补充，前端/巡检员自动带上 emoji + 图例。
 */

import type { TaskStatus } from "../core/state-manager.ts";

export interface StatusMeta {
  /** 单行显示的 emoji 标识，直观且不占宽度。 */
  emoji: string;
  /** 极短中文标签（≤3 字），用于 todo / 看板的状态列。 */
  short: string;
  /** 图例说明，解释该状态的含义与归属角色。 */
  legend: string;
}

export const STATUS_META: Record<TaskStatus, StatusMeta> = {
  TODO: { emoji: "⚪", short: "待办", legend: "未开始 / 待派发" },
  ASSIGNED: { emoji: "🟡", short: "已分配", legend: "已派发执行进程（派发器写入）" },
  DEVELOPING: { emoji: "🔵", short: "编码中", legend: "执行进程正在写码（dev-worker）" },
  DEV_ERROR: { emoji: "🟠", short: "编码错", legend: "编码软失败，可重派（3 次→阻塞）" },
  SELF_TESTED: { emoji: "🟣", short: "自测完", legend: "开发自测通过，待提 PR" },
  PR_SUBMITTED: { emoji: "🟦", short: "已提PR", legend: "PR 已提出，待审核" },
  PR_REVIEWING: { emoji: "🔶", short: "审核中", legend: "pr-reviewer（codex）审核中" },
  PR_REJECTED: { emoji: "🔴", short: "已驳回", legend: "审核驳回，待重做" },
  PR_APPROVED: { emoji: "🟢", short: "已确认", legend: "审核通过，可归并（完成态）" },
  BLOCKED: { emoji: "⛔", short: "阻塞", legend: "硬错误终态，需人工" },
};

/** 图例文本（供脚本头部打印）。 */
export function statusLegend(): string {
  return (Object.values(STATUS_META) as StatusMeta[])
    .map((m) => `${m.emoji} ${m.short}=${m.legend}`)
    .join("  ");
}

/** 取状态的 emoji+短标签（如 "🟦 已提PR"），未知状态回退原字符串。 */
export function statusBadge(status: TaskStatus): string {
  const m = STATUS_META[status];
  return m ? `${m.emoji} ${m.short}` : status;
}
