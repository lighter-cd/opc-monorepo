/**
 * 把流水线任务渲染成人类友好的 Markdown 清单（.ai/plan-tasks.md 的内容来源）。
 * 仅依赖 Task / PipelineState 的形状，运行时无副作用；副作用（写文件）由调用方负责。
 */

import type { PipelineState, Task } from "../core/state-manager.ts";
import { isTaskComplete } from "../core/state-manager.ts";
import { STATUS_META, statusLegend } from "./status-meta.ts";

/** 从任务 id（形如 M3-12）解析里程碑编号；无法解析则归入末尾分组。 */
function milestoneOf(task: Task): number {
  const m = /^M(\d+)-/.exec(task.id);
  return m ? Number(m[1]) : 999;
}

/**
 * 从任务说明（description）抽取「本轮将落地/修正的文档」：
 * 匹配 `documents/...\.md` 与裸 `xxx.md` 引用，去重并统一去掉 `documents/` 前缀，
 * 便于在清单里一眼看出哪些任务会触碰 api.md / data-model.md / deployment.md 等交付文档。
 * 仅扫 description（里程碑标题），不扫 technicalSpec，避免把 `.ai/plan.md` 等内部引用带进来。
 */
function docRefsOf(task: Task): string[] {
  const text = task.description ?? "";
  const matches =
    text.match(/documents\/[A-Za-z0-9_.\/-]+\.md|[A-Za-z0-9_-]+\.md/g) ?? [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of matches) {
    const norm = raw.replace(/^documents\//, "");
    if (!seen.has(norm)) {
      seen.add(norm);
      out.push(norm);
    }
  }
  return out;
}

/**
 * 渲染任务清单 Markdown：按里程碑 M0..M4 分组，列出状态、依赖、本轮落地/修正文档、说明，
 * 并在头部展示流水线 id / 阶段 / 当前迭代轮次 / 总体进度，便于人工评审与勾对。
 */
export function renderPipelineTasksMd(state: PipelineState): string {
  const tasks = [...state.tasks];
  const byMilestone = new Map<number, Task[]>();
  for (const t of tasks) {
    const ms = milestoneOf(t);
    const arr = byMilestone.get(ms) ?? [];
    arr.push(t);
    byMilestone.set(ms, arr);
  }
  const milestones = [...byMilestone.keys()].sort((a, b) => a - b);

  const done = tasks.filter((t) => isTaskComplete(t.status)).length;
  const lines: string[] = [];
  lines.push(`# 建设任务清单（来自 .ai/plan.md）`);
  lines.push("");
  lines.push(`> 状态图例：${statusLegend()}`);
  lines.push("");
  lines.push(
    `> 本文件由 \`opc-agent\` 自动生成：\`creator <p> codegen\` 播种时生成，每次 \`dev\` 循环结束后刷新。`,
  );
  lines.push(
    `> 流水线：${state.pipelineId}　阶段：${state.phase}　当前迭代轮次：第 ${state.round ?? 0} 轮　进度：${done}/${tasks.length}`,
  );
  lines.push("");

  for (const ms of milestones) {
    const arr = byMilestone.get(ms)!;
    lines.push(`## 里程碑 M${ms}（${arr.length} 项）`);
    lines.push("");
    lines.push(`| 状态 | 任务 | 依赖 | 本轮落地/修正文档 | 说明 |`);
    lines.push(`| --- | --- | --- | --- | --- | `);
    for (const t of arr) {
      const label = STATUS_META[t.status] ? `${STATUS_META[t.status].emoji} ${STATUS_META[t.status].short}` : t.status;
      const deps = t.dependencies.length ? t.dependencies.join(", ") : "—";
      const docs = docRefsOf(t);
      const docCell = docs.length ? docs.join("、") : "—";
      const desc = (t.description ?? "")
        .replace(/\|/g, "\\|")
        .replace(/\s*\n\s*/g, " ");
      lines.push(`| ${label} | \`${t.id}\` | ${deps} | ${docCell} | ${desc} |`);
    }
    lines.push("");
  }

  lines.push(`---`);
  lines.push(`最近刷新：${new Date().toISOString()}`);
  return lines.join("\n");
}
