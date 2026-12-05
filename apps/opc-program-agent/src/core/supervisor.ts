/**
 * 巡检员（supervise 命令的执行体）：**只汇报，不动手**。
 *
 * 由用户手工启动并长期运行（参照 scripts/todo.ts --watch 的清屏循环）：
 * - 每隔 N 秒取一次流水线快照，与上次快照 diff 出事件（新派发 / 完成 / 失败 / 异常 /
 *   执行进程死亡 / 停滞），通过飞书（OPC_FEISHU_WEBHOOK）推送；
 * - 不做任何补救动作（不杀进程、不补派）——补派由用户再次运行 dev 派发器完成。
 */

import { StateManager, latestActivePipeline, type Task } from "./state-manager.ts";
import { pipelinesDirPath } from "../memory/project-config.ts";
import { isStalled, collectAttention } from "./dispatcher.ts";
import { sendFeishu } from "../utils/notify.ts";
import { statusBadge } from "../utils/status-meta.ts";
import { createLogger } from "../utils/logger.ts";
import { getConfig } from "../config.ts";

/** 心跳超过该毫秒数视为停滞（与派发器保持一致）。 */
const STALL_MS = 10 * 60 * 1000;

export interface SupervisorOptions {
  projectPath: string;
  /** 轮询间隔秒数，默认 15。 */
  intervalSec?: number;
  /** 只跑一次（便于脚本化/CI 调用），不进入循环。 */
  once?: boolean;
}

interface TaskSnapshot {
  status: string;
  reviewStatus: string;
  pid: number;
  heartbeatAt: string;
}

function snapOf(t: Task): TaskSnapshot {
  return {
    status: t.status,
    reviewStatus: t.reviewStatus ?? "",
    pid: t.owner?.pid ?? 0,
    heartbeatAt: t.owner?.heartbeatAt ?? "",
  };
}

function pidAlive(pid: number): boolean {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function render(t: Task): string {
  const pid = t.owner?.pid ?? 0;
  const alive = pidAlive(pid);
  const hb = t.owner?.heartbeatAt ? Date.parse(t.owner.heartbeatAt) : NaN;
  const ageMin = Number.isFinite(hb) ? Math.round((Date.now() - hb) / 60000) : -1;
  const state = isStalled(t) ? "停滞" : alive ? "存活" : pid ? "已退出" : "未派发";
  return (
    `${t.id.padEnd(8)} ${statusBadge(t.status).padEnd(10)} ` +
    `${(t.reviewStatus ?? "-").padEnd(18)} pid=${String(pid || "-").padEnd(8)} ${state.padEnd(6)} ` +
    `心跳${ageMin >= 0 ? `${ageMin}分钟前` : "-"}`
  );
}

/**
 * 与上次快照对比，产出需要汇报的事件（标题 + 正文 + 去重键）。
 * 首次运行（prev 为空）只建立基线，不刷屏。
 */
export function diffEvents(
  prev: Map<string, TaskSnapshot> | null,
  tasks: Task[],
): { title: string; text: string; key: string }[] {
  if (!prev) return [];
  const events: { title: string; text: string; key: string }[] = [];
  for (const t of tasks) {
    const before = prev.get(t.id);
    const now = snapOf(t);
    if (!before) {
      events.push({
        title: `[opc] 新任务 ${t.id}`,
        text: `状态=${now.status}\n${t.description.slice(0, 200)}`,
        key: `new:${t.id}:${now.status}`,
      });
      continue;
    }
    if (before.status !== now.status) {
      events.push({
        title: `[opc] ${t.id} 状态变更 ${before.status} → ${now.status}`,
        text:
          now.status === "BLOCKED"
            ? `异常，需人工处理：\n${(t.errorLog ?? "").slice(0, 800)}`
            : now.status === "PR_APPROVED"
              ? `审核通过，可归并`
              : now.status === "PR_SUBMITTED"
                ? `已提 PR，等待审核（再次运行 dev 触发审核）`
                : `${(t.errorLog ?? "").slice(0, 500)}`,
        key: `status:${t.id}:${before.status}->${now.status}`,
      });
    }
    if (before.pid !== now.pid && now.pid > 0) {
      events.push({
        title: `[opc] ${t.id} 已派发`,
        text: `worker pid=${now.pid}\n目录=${t.workDir ?? "-"}`,
        key: `dispatch:${t.id}:${now.pid}`,
      });
    }
    // 进程死亡：之前有活着的 pid，现在没了，而任务仍在开发/编码中。
    if (
      before.pid > 0 &&
      !pidAlive(before.pid) &&
      (now.status === "ASSIGNED" || now.status === "DEVELOPING" || now.status === "SELF_TESTED" || now.status === "PR_REVIEWING") &&
      !pidAlive(now.pid)
    ) {
      events.push({
        title: `[opc] ${t.id} 执行进程已退出`,
        text: `任务仍在开发/审核中，可再次运行 dev 重派（会续接原会话）。\n${(t.errorLog ?? "").slice(0, 500)}`,
        key: `dead:${t.id}:${before.pid}`,
      });
    }
    if (isStalled(t) && before.heartbeatAt !== now.heartbeatAt) {
      events.push({
        title: `[opc] ${t.id} 疑似停滞`,
        text: `心跳超过 ${Math.round(STALL_MS / 60000)} 分钟未更新（pid=${now.pid} 仍存活）。`,
        key: `stall:${t.id}:${now.heartbeatAt}`,
      });
    }
  }
  return events;
}

export async function runSupervise(opts: SupervisorOptions): Promise<void> {
  const logger = createLogger({ level: getConfig().logLevel }).child("Supervisor");
  const sm = new StateManager(pipelinesDirPath(opts.projectPath));
  const intervalMs = Math.max(1, opts.intervalSec ?? 15) * 1000;

  let prev: Map<string, TaskSnapshot> | null = null;

  const tick = async () => {
    const active = latestActivePipeline(
      sm.list().filter((s) => s.projectPath === opts.projectPath),
    );
    if (!active) {
      process.stdout.write("无进行中的流水线状态。\n");
      return;
    }
    const state = sm.load(active.pipelineId);

    const events = diffEvents(prev, state.tasks);
    for (const e of events) {
      logger.info(`${e.title} | ${e.text.split("\n")[0]}`);
      await sendFeishu(e.title, e.text, e.key);
    }

    const attention = collectAttention(state);
    const lines = [
      `流水线 ${active.pipelineId.slice(0, 8)} · 阶段 ${active.phase} · 轮次 ${active.round ?? 0}`,
      ...state.tasks.map(render),
    ];
    if (attention.length) {
      lines.push("── 需关注 ──");
      for (const a of attention) lines.push(`${a.id}: ${a.reason}`);
    }
    if (!opts.once) process.stdout.write("\x1b[2J\x1b[0f");
    process.stdout.write(lines.join("\n") + "\n");

    prev = new Map(state.tasks.map((t) => [t.id, snapOf(t)]));
  };

  await tick();
  if (opts.once) return;
  setInterval(() => {
    void tick();
  }, intervalMs);
}
