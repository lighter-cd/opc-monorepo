/**
 * todo.ts — 把 `<project>/.ai/pipelines/*.json` 渲染成可反应实时状态的 todo list。
 *
 * 用法:
 *   npx tsx scripts/todo.ts <projectPath> [选项]
 *
 * 选项:
 *   --all          列出全部流水线（含 done/failed 终态）。
 *   --watch[=秒]   每 N 秒清屏刷新一次（默认 3 秒），形成活 todo（不依赖 dev 是否在跑）。
 *   --pipeline <id> 指定某条 pipelineId（取前 8 位即可）精确查看/重置。
 *   --no-review    不打印 reviewStatus 列。
 *   --errors       在 todo 后附加「失败原因」：列出 BLOCKED 或被 changes_requested 打回的任务及其 errorLog。
 *   --reset <sel>  把匹配的任务翻回 TODO（清空 errorLog/reviewStatus/branch），dev 会重新认领。
 *                   <sel> 可为：任务 id（如 M0-2）、id 前缀（如 M0-，含该前缀全部）、
 *                   或状态关键字（TODO/ASSIGNED/DEVELOPING/DEV_ERROR/SELF_TESTED/PR_SUBMITTED/
 *                   PR_REVIEWING/PR_REJECTED/PR_APPROVED/BLOCKED）。
 *                   注意：请在 dev 未运行时执行；执行后重跑 `npm start -- dev <project>`。
 *
 * 状态以 emoji 短标识呈现，图例见每屏顶部（状态语义与归属角色由 src/utils/status-meta.ts 统一维护）。
 */

import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { StateManager, latestActivePipeline, isTaskComplete } from "../src/core/state-manager.ts";
import { pipelinesDirPath } from "../src/memory/project-config.ts";
import { STATUS_META, statusLegend, statusBadge } from "../src/utils/status-meta.ts";
import type { PipelineState, Task, TaskStatus } from "../src/core/state-manager.ts";

const argv = process.argv.slice(2);
const projectPath = resolve(
  argv.find((a) => !a.startsWith("--") && a !== "-") ?? process.cwd(),
);
const flag = (name: string) => argv.includes(name);
const opt = (name: string) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : undefined;
};

const showAll = flag("--all");
const showErrors = flag("--errors");
const hideReview = flag("--no-review");
const resetArg = opt("--reset");
const pipelineFilter = opt("--pipeline");
const watchSec = (() => {
  const raw = opt("--watch");
  if (flag("--watch") && raw === undefined) return 3;
  if (raw === undefined) return 0;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : 3;
})();

/** 全部状态关键字（--reset 选择器与图例共用）。 */
const STATUS_LIST = Object.keys(STATUS_META) as TaskStatus[];

const dir = pipelinesDirPath(projectPath);
if (!existsSync(dir)) {
  console.log(`未找到流水线状态目录: ${dir}\n（先运行过 create/init/dev/ci 才会有）`);
  process.exit(0);
}
const sm = new StateManager(dir);

function render(s: PipelineState): string {
  const lines: string[] = [];
  const done = s.tasks.filter((t) => isTaskComplete(t.status)).length;
  const blocked = s.tasks.filter((t) => t.status === "BLOCKED").length;
  const reviewing = s.tasks.filter((t) => t.status === "PR_REVIEWING").length;
  const rejected = s.tasks.filter((t) => t.status === "PR_REJECTED").length;
  lines.push(
    `pipeline: ${s.pipelineId.slice(0, 8)}  phase=${s.phase}  round=${s.round ?? 0}` +
      `  |  完成 ${done}/${s.tasks.length}  (审核中 ${reviewing} / 驳回 ${rejected} / 阻塞 ${blocked})` +
      `  |  更新 ${s.updatedAt.slice(0, 19).replace("T", " ")}`,
  );
  if (s.requirements?.length) lines.push(`需求: ${s.requirements.join(", ")}`);
  lines.push(`图例: ${statusLegend()}`);
  lines.push("");
  for (const t of s.tasks) {
    const badge = statusBadge(t.status);
    const review = !hideReview && t.reviewStatus ? ` [${t.reviewStatus}]` : "";
    const branch = t.branch ? ` (${t.branch})` : "";
    const attempts =
      (t.devAttempts ?? 0) > 0 || (t.reviewAttempts ?? 0) > 0
        ? ` {dev:${t.devAttempts ?? 0},rev:${t.reviewAttempts ?? 0}}`
        : "";
    lines.push(
      `${badge} ${t.id} — ${(t.description ?? "").slice(0, 56)}${review}${branch}${attempts}`,
    );
  }
  return lines.join("\n");
}

function errorReport(s: PipelineState): string {
  const bad = s.tasks.filter(
    (t) => t.status === "BLOCKED" || t.reviewStatus === "changes_requested",
  );
  if (bad.length === 0) return "（没有阻塞或被打回的任务）";
  return bad
    .map((t) => {
      const head = `== ${t.id} [${t.status}${t.reviewStatus ? " / " + t.reviewStatus : ""}] ==`;
      return head + "\n" + (t.errorLog || "（无 errorLog）").slice(0, 1200);
    })
    .join("\n\n");
}

function chooseState(): PipelineState | null {
  const all = sm.list().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  if (pipelineFilter) return all.find((s) => s.pipelineId.startsWith(pipelineFilter)) ?? null;
  if (showAll) return null;
  return latestActivePipeline(all) ?? all[0] ?? null;
}

// ── --reset 模式（写回状态，幂等可重跑） ────────────────────────────────
if (resetArg) {
  const all = sm.list().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const target =
    (pipelineFilter && all.find((s) => s.pipelineId.startsWith(pipelineFilter))) ??
    latestActivePipeline(all) ??
    all[0];
  if (!target) {
    console.log("未找到目标流水线。");
    process.exit(1);
  }
  const sel = resetArg;
  const matches = (t: Task) =>
    (STATUS_LIST as readonly string[]).includes(sel.toUpperCase())
      ? t.status === sel.toUpperCase()
      : t.id === sel || t.id.startsWith(sel);
  let n = 0;
  for (const t of target.tasks) {
    if (matches(t)) {
      t.status = "TODO";
      delete t.errorLog;
      delete t.reviewStatus;
      delete t.reviewComments;
      delete t.branch;
      delete t.workDir;
      n++;
    }
  }
  sm.save(target);
  console.log(
    `已重置 ${n} 个任务为 TODO（pipeline ${target.pipelineId.slice(0, 8)}）。\n` +
      `请在 dev 未运行时执行；之后重跑: npm start -- dev ${projectPath}`,
  );
  process.exit(0);
}

// ── 查看模式 ─────────────────────────────────────────────────────────────
function snapshot(): string {
  const all = sm.list().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  if (showAll) return all.map(render).join("\n\n" + "─".repeat(60) + "\n\n");

  const s = chooseState();
  if (!s) return "无流水线状态。";
  let out = render(s);
  if (showErrors) out += "\n\n── 失败原因 ──\n" + errorReport(s);
  return out;
}

if (watchSec > 0) {
  const tick = () => {
    process.stdout.write("\x1b[2J\x1b[0f");
    process.stdout.write(snapshot() + "\n");
  };
  tick();
  setInterval(tick, watchSec * 1000);
} else {
  console.log(snapshot());
}
