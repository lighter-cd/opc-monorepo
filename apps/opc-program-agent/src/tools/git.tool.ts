/**
 * Git operations via child_process. Used by DeveloperAgent,
 * ReviewerAgent and CIOperatorAgent.
 */

import { execSync, type ExecSyncOptions } from "node:child_process";

export interface GitResult {
  ok: boolean;
  output: string;
  error?: string;
}

/** 主分支默认名：master 与 main 均合法，默认 master（用户可预先准备任一）。 */
export const DEFAULT_BRANCH = "master";

/**
 * 解析主分支名：master 与 main 均合法，优先 master，其次 main；
 * 都不存在时回退 DEFAULT_BRANCH。让同一套管线在默认 master 仓库与历史 main
 * 仓库上都能工作（ADR：用户预先准备主分支，命名二选一）。
 */
export function resolveMainBranch(cwd: string): string {
  if (run(cwd, ["rev-parse", "--verify", "master"]).ok) return "master";
  if (run(cwd, ["rev-parse", "--verify", "main"]).ok) return "main";
  return DEFAULT_BRANCH;
}

function run(cwd: string, args: string[]): GitResult {
  try {
    const output = String(execSync(`git ${args.join(" ")}`, {
      cwd,
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "pipe"],
    }));
    return { ok: true, output: output.trim() };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    return {
      ok: false,
      output: (e.stdout ?? "").trim(),
      error: (e.stderr ?? e.message ?? String(err)).trim(),
    };
  }
}

export function gitStatus(cwd: string): {
  branch: string;
  dirty: boolean;
  files: string[];
} {
  const branch = run(cwd, ["branch", "--show-current"]).output;
  const porcelain = run(cwd, ["status", "--porcelain"]).output;
  const dirty = porcelain.length > 0;
  const files = porcelain
    .split("\n")
    .filter(Boolean)
    .map((l) => l.slice(3).trim());
  return { branch, dirty, files };
}

export function gitCreateBranch(cwd: string, branchName: string): GitResult {
  return run(cwd, ["checkout", "-b", branchName]);
}

export function gitAddAll(cwd: string): GitResult {
  return run(cwd, ["add", "-A"]);
}

export function gitCommit(cwd: string, message: string): GitResult {
  return run(cwd, ["commit", "-m", `"${message.replace(/"/g, '\\"')}"`]);
}

export function gitPush(cwd: string, branch: string, remote = "origin"): GitResult {
  return run(cwd, ["push", "-u", remote, branch]);
}

/** Diff between two refs. */
export function gitDiff(cwd: string, base: string, head: string): string {
  // `-- .` pathspec：git 根可能高于 cwd（如仓库根在聚合根的上级），
  // 把 diff 限定在 cwd 子树内，避免审查/CI 看到聚合根之外的变更。
  const res = run(cwd, ["diff", base, head, "--", "."]);
  return res.ok ? res.output : res.error ?? "";
}

/** Names of files changed between base and head (scoped to cwd subtree). */
export function gitChangedFiles(cwd: string, base: string, head: string): string[] {
  const res = run(cwd, ["diff", "--name-only", base, head, "--", "."]);
  return res.ok
    ? res.output.split("\n").filter(Boolean)
    : [];
}

export function gitCheckout(cwd: string, target: string): GitResult {
  return run(cwd, ["checkout", target]);
}

/** 强制切到 target 并丢弃工作树改动（用于释放被旧运行残留占用的分支/清理脏树，谨慎使用）。 */
export function gitCheckoutForce(cwd: string, target: string): GitResult {
  return run(cwd, ["checkout", "-f", target]);
}

/** Checkout target branch, then merge the feature branch into it. */
export function gitMergeBase(cwd: string, branch: string, target?: string): GitResult {
  const t = target ?? resolveMainBranch(cwd);
  const co = gitCheckout(cwd, t);
  if (!co.ok) return co;
  return run(cwd, ["merge", branch]);
}

/**
 * 前置校验：目标仓库须由用户预先准备好（用户职责边界）。
 * @param requireRemote 是否要求 origin remote + origin/<主分支>（默认 true）。
 *        `--local` 模式下传 false：只校验是 git 仓库且存在本地主分支（master/main 均可），
 *        不依赖远程。
 * 任一不满足则抛出带明确引导的错，提示用户先 `git init` / `git remote add origin` / 首次提交。
 * 主分支名 master/main 均可，默认引导用户创建 master。
 */
export function ensureGitRepo(cwd: string, requireRemote = true): void {
  const isRepo = run(cwd, ["rev-parse", "--is-inside-work-tree"]);
  if (!isRepo.ok) {
    throw new Error(
      `目标目录不是 git 仓库。按本工具约定，仓库由用户预先准备好：\n` +
        `  cd <项目> && git init && git checkout -b master && git commit --allow-empty -m "init"` +
        (requireRemote ? ` && git remote add origin <远程地址> && git push -u origin master` : ``),
    );
  }
  const hasLocalMain =
    run(cwd, ["rev-parse", "--verify", "master"]).ok ||
    run(cwd, ["rev-parse", "--verify", "main"]).ok;
  if (!hasLocalMain) {
    throw new Error(
      `目标仓库不存在 master/main 分支。请先：git checkout -b master && git commit --allow-empty -m "init"` +
        (requireRemote ? ` && git push -u origin master` : ``),
    );
  }
  if (requireRemote) {
    const remote = run(cwd, ["remote", "get-url", "origin"]);
    if (!remote.ok) {
      throw new Error(
        `目标仓库缺少 origin remote（--local 模式可跳过远程依赖）。请先：` +
          `git remote add origin <远程地址> && git push -u origin master`,
      );
    }
    const hasRemoteMain =
      run(cwd, ["rev-parse", "--verify", "origin/master"]).ok ||
      run(cwd, ["rev-parse", "--verify", "origin/main"]).ok;
    if (!hasRemoteMain) {
      throw new Error(
        `目标仓库的 origin 没有 master/main 分支。请先：git push -u origin master`,
      );
    }
  }
}

/** 拉取远程更新（默认 origin）。--local 模式不调用。 */
export function gitFetch(cwd: string, remote = "origin"): GitResult {
  return run(cwd, ["fetch", remote]);
}

/**
 * 切到主分支（默认 master，master/main 均可；供 DeveloperAgent 在开辟特性分支前从主分支基线起步）。
 * @param remote 提供时额外 ff-only 合并 `<remote>/<主分支>`；`--local` 模式不传 remote，仅切到本地主分支。
 */
export function gitSyncMain(cwd: string, remote?: string): GitResult {
  const main = resolveMainBranch(cwd);
  const co = gitCheckout(cwd, main);
  if (!co.ok) return co;
  if (!remote) return { ok: true, output: "local mode: skipped remote sync" };
  return run(cwd, ["merge", "--ff-only", `${remote}/${main}`]);
}

/**
 * 为某任务开辟独立 linked worktree（隔离分支 + 文件），让并发 DeveloperAgent
 * 各自在独立目录工作、互不踩踏。worktree 的分支 ref 落在主仓库 .git 中，
 * 故归并时 ReviewerAgent 可在主仓库按分支名 merge。
 * @param cwd 主仓库路径（worktree 由此创建）。
 * @param workDir 新 worktree 目录（须不存在）。
 * @param branch 任务分支名（feature/<id>）。
 * @param base 基线 ref（origin/<主分支> 或本地主分支）。
 * @param createBranch true=`-b` 新建分支；false=复用已存在分支（resume 幂等）。
 */
export function gitWorktreeAdd(
  cwd: string,
  workDir: string,
  branch: string,
  base: string,
  createBranch = true,
): GitResult {
  // createBranch=false：复用已存在分支（resume 幂等）；base 不再适用，仅 checkout 该分支。
  // -f 允许分支在其它残留 worktree 被 checkout 时仍接管（崩溃残留兜底）。
  const args = ["worktree", "add", workDir];
  if (createBranch) {
    args.push("-b", branch, base);
  } else {
    args.push("-f", branch);
  }
  return run(cwd, args);
}

/** 移除 worktree 工作目录（分支 ref 保留，供归并）。--force 允许脏树/锁。 */
export function gitWorktreeRemove(cwd: string, workDir: string): GitResult {
  return run(cwd, ["worktree", "remove", "--force", workDir]);
}

/** 清理失效的 worktree 登记（避免残留锁定）。 */
export function gitWorktreePrune(cwd: string): GitResult {
  return run(cwd, ["worktree", "prune"]);
}

export interface WorktreeEntry {
  path: string;
  /** 形如 refs/heads/feature/M0-1；游离 HEAD 时为 "(detached)"。 */
  branch: string;
}

/**
 * 列出已登记的 worktree（git worktree list --porcelain）。
 * 确定性目录方案下用于判定「本任务的 worktree 是否已存在且分支正确」，
 * 从而做到重跑复用同一目录、而不是每次新建。
 */
export function gitWorktreeList(cwd: string): WorktreeEntry[] {
  const res = run(cwd, ["worktree", "list", "--porcelain"]);
  if (!res.ok) return [];
  const out: WorktreeEntry[] = [];
  let current: WorktreeEntry | null = null;
  for (const line of res.output.split("\n")) {
    if (line.startsWith("worktree ")) {
      current = { path: line.slice("worktree ".length), branch: "" };
      out.push(current);
    } else if (line.startsWith("branch ") && current) {
      current.branch = line.slice("branch ".length);
    }
  }
  return out;
}

/** 读取某目录下的当前分支名；失败返回空串。 */
export function gitCurrentBranch(cwd: string): string {
  const res = run(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]);
  return res.ok ? res.output.trim() : "";
}

/** 读取远端地址（默认 origin），用于判定托管平台（Gitee/GitHub/自建）以选择 PR 实现。 */
export function gitRemoteUrl(cwd: string, remote = "origin"): string {
  const res = run(cwd, ["remote", "get-url", remote]);
  return res.ok ? res.output.trim() : "";
}

export function gitLog(cwd: string, n = 10): string {
  const res = run(cwd, ["log", `-${n}`, "--oneline"]);
  return res.ok ? res.output : "";
}
