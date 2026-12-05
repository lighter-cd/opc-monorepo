import { existsSync, readFileSync } from "node:fs";

export interface ParsedPlanTask {
  /** 任务编号，如 `M0-1`。 */
  id: string;
  /** 所属里程碑序号，如 `0`。 */
  milestone: number;
  /** 任务标题（表格第二列，去粗体标记）。 */
  title: string;
  /** 原始 markdown 表格行，作为开发 agent 的实现依据之一。 */
  rawRow: string;
}

// 只要求首列为 `M<里程碑>-<序号>`，对表头行数/列数差异鲁棒。
const TASK_ROW = /^\s*\|\s*(M\d+)-(\d+)\s*\|\s*([^|\n]+?)\s*\|/;
const MILESTONE_HEADING = /^##\s*2\.?\s*里程碑/;
const ANY_HEADING = /^##\s/;

/**
 * 解析 `.ai/plan.md` 的「## 2. 里程碑」任务表，提取所有 `Mx-y` 任务。
 *
 * 仅供 `creator codegen` 把已验收的建设计划转成可执行的开发任务列表；
 * 解析只依赖任务编号这一稳定特征，不依赖表头文案或列数，因此对 claude
 * 重新生成的计划（结构小变）仍可用。
 */
export function parsePlanTasks(planPath: string): ParsedPlanTask[] {
  if (!existsSync(planPath)) return [];
  const lines = readFileSync(planPath, "utf-8").split("\n");
  const tasks: ParsedPlanTask[] = [];
  let inMilestone = false;
  for (const line of lines) {
    if (MILESTONE_HEADING.test(line)) {
      inMilestone = true;
      continue;
    }
    if (inMilestone && ANY_HEADING.test(line)) break; // 离开里程碑章节
    const m = TASK_ROW.exec(line);
    if (inMilestone && m) {
      const milestone = parseInt(m[1].slice(1), 10);
      const id = `${m[1]}-${m[2]}`;
      const title = m[3].replace(/\*\*/g, "").replace(/[`]/g, "").trim();
      tasks.push({ id, milestone, title, rawRow: line.trim() });
    }
  }
  return tasks;
}
