/**
 * 任务 worktree 的**确定性**管理（dev 执行进程与派发器共用的唯一入口）。
 *
 * 设计要点（解决「同一任务出现多个目录 / 分不清哪个在用 / 出错后从零重做」）：
 * - 目录固定为 `<project>/.ai/wt/<taskId>`，不再用 mkdtemp 随机后缀，因此重跑必然命中同一目录；
 * - 目录已登记且分支正确时**直接复用**（保住 WIP 提交与脏文件），只有残留/损坏才重建；
 * - 目录写进 `.gitignore`，避免主工作树 `git add -A` 把嵌套 worktree 当 gitlink 提交；
 * - 主工作树里**未提交**的关键文件不复制进 worktree（会被提交且在 merge 时冲突），
 *   改放影子目录 `<project>/.ai/wt/<taskId>.ctx/`，供 agent 只读参考。
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, copyFileSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import {
  gitCheckout,
  gitCheckoutForce,
  gitFetch,
  gitWorktreeAdd,
  gitWorktreeRemove,
  gitWorktreePrune,
  gitWorktreeList,
  gitCurrentBranch,
  resolveMainBranch,
  type GitResult,
} from "../tools/git.tool.ts";

/** worktree 根目录相对项目根的路径（.ai/wt），同时被写入 .gitignore。 */
const WT_ROOT = ".ai/wt";

/** 同步到影子目录的「主工作树版本」文件白名单（未提交/未跟踪的关键上下文）。 */
const CONTEXT_FILES = [
  ".claude/considerations-cn.md",
  ".ai/plan.md",
  ".ai/plan-brief.md",
  ".ai/plan-tasks.md",
];

function safeId(taskId: string): string {
  return taskId.replace(/[^A-Za-z0-9_-]/g, "_");
}

/** 任务的确定性 worktree 目录：`<project>/.ai/wt/<taskId>`。 */
export function worktreeDirFor(projectPath: string, taskId: string): string {
  return join(projectPath, WT_ROOT, safeId(taskId));
}

/** 影子上下文目录（同在 .ai/wt 下，一并被忽略）。 */
export function contextDirFor(projectPath: string, taskId: string): string {
  return `${worktreeDirFor(projectPath, taskId)}.ctx`;
}

/** PR 审核报告目录：`<project>/.ai/pr-reviews/`（工作区，不污染功能分支）。 */
export function prReviewsDir(projectPath: string): string {
  return join(dirname(pipelinesDirPathForWt(projectPath)), "pr-reviews");
}

/** 幂等地把 `.ai/pr-reviews/` 写进项目 .gitignore（与 .ai/wt/ 同样处理）。 */
export function ensurePrReviewsGitignore(projectPath: string): void {
  const dir = prReviewsDir(projectPath);
  mkdirSync(dir, { recursive: true });
  const file = join(projectPath, ".gitignore");
  let content = "";
  try {
    content = readFileSync(file, "utf-8");
  } catch {
    content = "";
  }
  const lines = content.split("\n").map((l) => l.trim());
  const entry = ".ai/pr-reviews/";
  if (lines.includes(entry)) return;
  const prefix = content.length > 0 && !content.endsWith("\n") ? "\n" : "";
  writeFileSync(file, `${content}${prefix}\n${entry}\n`);
}

/**
 * 读取任务最近一轮的 PR 审核报告全文（用作重做轮的权威输入）。
 * 文件命名 `<taskId>-r<N>.md`，按轮次数字取最大一份；不存在则返回 undefined。
 */
export function readLatestPrReview(projectPath: string, taskId: string): string | undefined {
  const dir = prReviewsDir(projectPath);
  if (!existsSync(dir)) return undefined;
  const files = readdirSync(dir).filter(
    (f) => f.startsWith(`${safeId(taskId)}-r`) && f.endsWith(".md"),
  );
  if (files.length === 0) return undefined;
  const latest = files.sort((a, b) => roundOf(a) - roundOf(b))[files.length - 1];
  try {
    return readFileSync(join(dir, latest), "utf-8");
  } catch {
    return undefined;
  }
}

function roundOf(name: string): number {
  const m = /r(\d+)\.md$/.exec(name);
  return m ? Number(m[1]) : 0;
}

/** 返回项目 .ai 目录（pipelines/ 的父目录），供 pr-reviews 等兄弟目录推导。 */
function pipelinesDirPathForWt(projectPath: string): string {
  // 与 memory/project-config.ts 的 pipelinesDirPath 同源：<project>/.ai/pipelines
  return join(projectPath, ".ai", "pipelines");
}

/** 幂等地把 `.ai/wt/` 写进项目 .gitignore（文件不存在则创建）。 */
export function ensureGitignore(projectPath: string): void {
  const file = join(projectPath, ".gitignore");
  let content = "";
  try {
    content = readFileSync(file, "utf-8");
  } catch {
    content = "";
  }
  const lines = content.split("\n").map((l) => l.trim());
  if (lines.includes(`${WT_ROOT}/`) || lines.includes(WT_ROOT)) return;
  const prefix = content.length > 0 && !content.endsWith("\n") ? "\n" : "";
  writeFileSync(file, `${content}${prefix}\n${WT_ROOT}/\n`);
}

/**
 * 把主工作树的白名单文件复制到影子目录，供 agent 只读参考。
 * 目的是让 agent 看到**未提交的最新版本**（worktree 检出的是 HEAD 旧版），
 * 同时不把脏文件带进 worktree 以免被提交或与 merge 冲突。
 */
export function syncContextDir(projectPath: string, taskId: string): string {
  const ctxDir = contextDirFor(projectPath, taskId);
  mkdirSync(ctxDir, { recursive: true });
  for (const rel of CONTEXT_FILES) {
    const src = join(projectPath, rel);
    if (!existsSync(src)) continue;
    const dst = join(ctxDir, rel);
    mkdirSync(dirname(dst), { recursive: true });
    try {
      copyFileSync(src, dst);
    } catch {
      /* 单个文件复制失败不影响整体 */
    }
  }
  return ctxDir;
}

/**
 * 准备任务的 worktree：**已存在且合法则复用**，否则清理重建。
 * 返回目录路径；致命错误返回 null 并把原因写入 errors。
 *
 * @param local --local 模式：不 fetch、基线只用本地主分支。
 */
export function prepareTaskWorktree(
  projectPath: string,
  taskId: string,
  local: boolean,
  errors: string[],
): string | null {
  const main = resolveMainBranch(projectPath);
  const branch = `feature/${taskId}`;
  // .gitignore 必须**先于** worktree 创建写好，否则主工作树 git add 会把它当嵌入仓库。
  ensureGitignore(projectPath);

  let dir = worktreeDirFor(projectPath, taskId);

  // 1) 已登记 + .git 存在 + 分支正确 → 直接复用（不 checkout、不 reset，保住进展）。
  const registered = gitWorktreeList(projectPath).some(
    (w) => w.path === dir && w.branch === `refs/heads/${branch}`,
  );
  if (registered && existsSync(join(dir, ".git")) && gitCurrentBranch(dir) === branch) {
    return dir;
  }

  // 2) 残留或不可用 → 清理后重建。
  if (registered || existsSync(dir)) {
    gitWorktreeRemove(projectPath, dir);
    gitWorktreePrune(projectPath);
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      /* 下面统一处理 */
    }
  }
  if (existsSync(dir)) {
    // 删不掉（root 属主文件 / 被容器挂载）：降级到带时间戳的目录，保证本轮仍能跑下去。
    const alt = `${dir}-${Date.now()}`;
    errors.push(`worktree 目录无法清理（权限或占用），本轮改用 ${alt}`);
    dir = alt;
  }

  // 3) 新建：把主工作树切回主分支释放可能被占用的分支，再按基线优先级创建。
  const co = gitCheckout(projectPath, main);
  if (!co.ok) gitCheckoutForce(projectPath, main);
  if (!local) {
    const fetch = gitFetch(projectPath);
    if (!fetch.ok) errors.push(`git fetch 失败（基于本地基线继续）: ${fetch.error}`);
  }
  const bases = local ? [main] : [`origin/${main}`, main];
  let created = true;
  let r: GitResult | null = null;
  for (const base of bases) {
    r = gitWorktreeAdd(projectPath, dir, branch, base, created);
    if (r.ok) break;
    if (/already exists/i.test(r.error ?? "")) {
      // 分支已存在（上一轮 WIP 提交）：复用该分支，去 -b 重试。
      created = false;
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
      r = gitWorktreeAdd(projectPath, dir, branch, base, false);
      if (r.ok) break;
    }
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
    gitWorktreePrune(projectPath);
  }
  if (!r || !r.ok) {
    errors.push(`worktree 创建失败: ${r?.error ?? "未知错误"}`);
    return null;
  }
  return dir;
}

/**
 * 移除任务 worktree（分支 ref 保留）。由派发器在任务 approved / 收尾时调用；
 * dev 执行进程**不再**在结束时删除，以便下轮在同一目录续做。
 */
export function removeTaskWorktree(projectPath: string, taskId: string): boolean {
  const dir = worktreeDirFor(projectPath, taskId);
  const registered = gitWorktreeList(projectPath).some((w) => w.path === dir);
  if (registered) {
    const r = gitWorktreeRemove(projectPath, dir);
    if (!r.ok) {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        return false;
      }
    }
  }
  gitWorktreePrune(projectPath);
  try {
    rmSync(contextDirFor(projectPath, taskId), { recursive: true, force: true });
  } catch {
    /* ignore */
  }
  return true;
}
