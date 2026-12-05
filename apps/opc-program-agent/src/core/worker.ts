/**
 * 执行进程（dev-worker 命令的执行体）：**一个进程只做一个任务**，跑完自动退出。
 *
 * 由派发器 spawn（detached），因此：
 * - 从状态文件认领的租约里取 taskId，重跑时 workDir 与上次一致 → 续接同一 Claude session；
 * - 定期刷新 owner.heartbeatAt，供巡检员判定存活/停滞；
 * - 结果写回状态（ASSIGNED→DEVELOPING→SELF_TESTED→PR_SUBMITTED / DEV_ERROR / BLOCKED），
 *   进程即结束；不做审核（审核由派发器派发的 pr-reviewer 负责）。
 */

import { hostname } from "node:os";
import { basename, resolve } from "node:path";

import { StateManager, latestActivePipeline, MAX_DEV_ATTEMPTS, type Task } from "./state-manager.ts";
import { pipelinesDirPath } from "../memory/project-config.ts";
import { isHardError } from "./task-filter.ts";
import { prepareTaskWorktree, worktreeDirFor, readLatestPrReview } from "./worktree.ts";
import {
  gitAddAll,
  gitCommit,
  gitPush,
  gitStatus,
  gitRemoteUrl,
  resolveMainBranch,
} from "../tools/git.tool.ts";
import { createPrProvider, parseRemote } from "../tools/pr.ts";
import { DeveloperAgent } from "../agents/developer.agent.ts";
import { createLogger } from "../utils/logger.ts";
import { getConfig } from "../config.ts";
import { sendFeishu, buildTag } from "../utils/notify.ts";

/** 心跳刷新最小间隔，避免频繁写状态文件。 */
const HEARTBEAT_MS = 30_000;

export interface WorkerOptions {
  projectPath: string;
  taskId: string;
  local?: boolean;
  /** --submit-only：跳过开发，直接对已完成的 feature/<id> 分支提出 PR（用于归正后补提 PR，不重跑开发）。 */
  submitOnly?: boolean;
}

export interface WorkerResult {
  ok: boolean;
  taskId: string;
  message: string;
}

export async function runWorker(opts: WorkerOptions): Promise<WorkerResult> {
  const logger = createLogger({ level: getConfig().logLevel }).child(`Worker:${opts.taskId}`);
  const sm = new StateManager(pipelinesDirPath(opts.projectPath));
  const active = latestActivePipeline(
    sm.list().filter((s) => s.projectPath === opts.projectPath),
  );
  if (!active) {
    return { ok: false, taskId: opts.taskId, message: "没有进行中的流水线状态" };
  }
  const pipelineId = active.pipelineId;
  const initial = sm.load(pipelineId).tasks.find((t) => t.id === opts.taskId);
  if (!initial) {
    return { ok: false, taskId: opts.taskId, message: `任务不存在: ${opts.taskId}` };
  }

  // ── 启动先落盘 ──────────────────────────────────────────────────────
  // 目录已存在且有未提交内容（上一轮崩溃/被 kill 留下的半成品）时，先提交并推送到
  // 远程 feature/<id>，避免上轮产出在本轮被覆盖或回滚丢失。
  const prepErrors: string[] = [];
  const workDir = prepareTaskWorktree(
    opts.projectPath,
    opts.taskId,
    opts.local ?? false,
    prepErrors,
  );
  if (!workDir) {
    logger.warn(`worktree 准备失败（交由 develop 再试一次）: ${prepErrors.join("; ")}`);
  } else {
    const st = gitStatus(workDir);
    if (st.dirty) {
      gitAddAll(workDir);
      const kept = gitCommit(
        workDir,
        `wip: ${opts.taskId} 执行前落盘（承接上一轮未提交内容）`,
      );
      if (kept.ok) {
        if (!(opts.local ?? false)) gitPush(workDir, `feature/${opts.taskId}`);
        logger.info(
          `检测到 ${st.files.length} 项上轮未提交内容，已先提交并推送到 feature/${opts.taskId}`,
        );
      } else {
        logger.warn(`上轮未提交内容落盘失败: ${kept.error}`);
      }
    }
  }

  // 租约（派发器已写入则沿用，手动启动时补一个）。
  const nowIso = new Date().toISOString();
  const ownerBase = initial.owner ?? {
    pid: process.pid,
    host: hostname(),
    startedAt: nowIso,
    heartbeatAt: nowIso,
  };
  // workDir 先落盘：developer 靠 task.workDir === 当前目录 决定是否 resume。
  const resolvedDir = workDir ?? worktreeDirFor(opts.projectPath, opts.taskId);
  sm.updateTask(pipelineId, opts.taskId, {
    status: "ASSIGNED",
    assignedAgent: "DeveloperAgent",
    branch: initial.branch ?? `feature/${opts.taskId}`,
    workDir: resolvedDir,
    // sessionId 在此**不动**：重派时必须保留，才能续接上一轮会话。
    owner: { ...ownerBase, heartbeatAt: nowIso },
  });

  let lastHb = Date.now();
  const heartbeat = () => {
    const now = Date.now();
    if (now - lastHb < HEARTBEAT_MS) return;
    lastHb = now;
    try {
      sm.updateTask(pipelineId, opts.taskId, {
        owner: { ...ownerBase, heartbeatAt: new Date().toISOString() },
      });
    } catch {
      /* 心跳失败不影响主流程 */
    }
  };

  // --submit-only：跳过开发，直接对已完成的 feature/<id> 分支提出 PR。
  if (opts.submitOnly) {
    sm.updateTask(pipelineId, opts.taskId, { status: "SELF_TESTED" });
    const submit = await submitPr(opts.projectPath, initial, opts.local ?? false);
    const done = submit.status === "PR_SUBMITTED" || submit.status === "PR_APPROVED";
    sm.updateTask(pipelineId, opts.taskId, {
      status: submit.status,
      branch: `feature/${opts.taskId}`,
      workDir: resolvedDir,
      prUrl: submit.prUrl,
      errorLog: done ? "" : submit.errorLog,
      devAttempts: done ? 0 : (initial.devAttempts ?? 0) + 1,
      owner: { ...ownerBase, pid: 0, heartbeatAt: new Date().toISOString() },
    });
    const message = done
      ? `${opts.taskId} PR 已提出${submit.prUrl ? `：${submit.prUrl}` : ""}（submit-only）`
      : `${opts.taskId} PR 提出失败(${submit.status})：${submit.errorLog.slice(0, 300)}`;
    const tag = buildTag(basename(resolve(opts.projectPath)), "执行器");
    await sendFeishu(
      `${tag} ${opts.taskId} ${done ? "完成" : submit.status}`,
      message,
      `worker:${opts.taskId}:${submit.status}`,
    );
    return { ok: done, taskId: opts.taskId, message };
  }

  // 进入编码阶段（供看板区分「已分配」与「正在写码」）。
  sm.updateTask(pipelineId, opts.taskId, { status: "DEVELOPING" });

  const dev = new DeveloperAgent();
  // 修复轮：优先用本地审核报告全文（权威输入），否则退回状态里存的 reviewComments。
  const priorReport =
    initial.reviewStatus === "changes_requested"
      ? readLatestPrReview(opts.projectPath, opts.taskId) ?? initial.reviewComments
      : undefined;
  const reviewComments = initial.reviewStatus === "changes_requested" ? priorReport : undefined;

  // 续接关键：必须把**解析后**的 workDir 传给 develop。initial 是派发前的快照，
  // 其 workDir 可能还是 undefined，直接传会导致 `task.workDir === workDir` 判定失败、
  // 会话续接被静默跳过（表现为「每轮都从零开始」）。sessionId 沿用 initial 的。
  const taskForDev = { ...initial, workDir: resolvedDir };
  const res = await dev.develop(
    opts.projectPath,
    taskForDev,
    reviewComments,
    opts.local ?? false,
    heartbeat,
  );

  const errorLog = res.errors.join("\n");
  // ── 提交与推送已在 develop 内完成；此处**提出 PR**，PR 提出成功才算任务完成 ──
  let prUrl: string | undefined;
  let status: Task["status"];
  let finalErrorLog = errorLog;

  if (!res.ok) {
    // 编码软/硬失败：先标 DEV_ERROR（硬错或连续超限后续统一升级 BLOCKED）。
    status = "DEV_ERROR";
    finalErrorLog = errorLog;
  } else if (opts.local) {
    // --local 无远端：不提 PR，推送也已跳过，视为完成（审核在本地无法进行）。
    status = "PR_APPROVED";
  } else {
    // 开发自测通过，进入「待提 PR」阶段。
    sm.updateTask(pipelineId, opts.taskId, { status: "SELF_TESTED" });
    const submit = await submitPr(opts.projectPath, taskForDev, opts.local ?? false);
    status = submit.status;
    prUrl = submit.prUrl;
    finalErrorLog = submit.errorLog;
    if (submit.status === "PR_SUBMITTED") {
      logger.info(`${opts.taskId} PR 已提出：${submit.prUrl ?? "(无地址)"}`);
    } else if (submit.status !== "PR_APPROVED") {
      logger.error(`${opts.taskId} ${submit.errorLog}`);
    }
  }

  // 失败尝试累计：达「已提 PR / 已通过」不计；其余（编码失败、PR 软失败）均计一次。
  // 非硬错的 DEV_ERROR 连续达 MAX_DEV_ATTEMPTS → 升级 BLOCKED，避免 PR 软失败被无限重派。
  const reachedPr = status === "PR_SUBMITTED" || status === "PR_APPROVED";
  let devAttempts = reachedPr ? 0 : (initial.devAttempts ?? 0) + 1;
  const softExhausted = status === "DEV_ERROR" && devAttempts >= MAX_DEV_ATTEMPTS;
  const hard = isHardError(finalErrorLog, res.errorSubtype) || softExhausted;
  if (status === "DEV_ERROR" && hard) {
    status = "BLOCKED";
    finalErrorLog =
      `任务连续失败达 ${MAX_DEV_ATTEMPTS} 次，升级为 BLOCKED：\n${finalErrorLog}`;
  }

  const done = reachedPr;
  sm.updateTask(pipelineId, opts.taskId, {
    status,
    branch: res.branch,
    workDir: res.workDir ?? resolvedDir,
    sessionId: res.sessionId,
    errorLog: done ? "" : finalErrorLog,
    prUrl,
    devAttempts,
    // 进程即将退出：清空 pid 让派发器能立刻重派（isOwned 判定 pid 存活）。
    owner: { ...ownerBase, pid: 0, heartbeatAt: new Date().toISOString() },
  });

  const message =
    status === "PR_SUBMITTED" || status === "PR_APPROVED"
      ? `${opts.taskId} 完成（分支 ${res.branch}${prUrl ? `，PR ${prUrl}` : ""}）`
      : `${opts.taskId} ${status === "BLOCKED" ? "异常(BLOCKED)" : "失败(DEV_ERROR)"}：${finalErrorLog.slice(0, 300)}`;
  if (done) logger.info(message);
  else logger.error(message);

  // 执行器完成：向用户飞书推送结果，标题带 `[opc-agent][项目名][执行器]` 前缀。
  const tag = buildTag(basename(resolve(opts.projectPath)), "执行器");
  const title =
    done
      ? `${tag} ${opts.taskId} 完成`
      : `${tag} ${opts.taskId} ${status === "BLOCKED" ? "异常(BLOCKED)" : "失败(DEV_ERROR)"}`;
  await sendFeishu(title, message, `worker:${opts.taskId}:${status}`);

  return { ok: done, taskId: opts.taskId, message };
}

/**
 * 对已完成的 feature/<id> 分支提出 PR（SELF_TESTED → PR_SUBMITTED）。
 * 正常开发完成后与 `--submit-only` 补提 PR 共用，避免两处重复实现 createPr 逻辑。
 * --local 无远端：不提 PR，直接视为 PR_APPROVED。
 */
async function submitPr(
  projectPath: string,
  task: Task,
  local: boolean,
): Promise<{ status: Task["status"]; prUrl?: string; errorLog: string }> {
  if (local) return { status: "PR_APPROVED", errorLog: "" };
  const remote = gitRemoteUrl(projectPath);
  if (!remote) {
    return { status: "BLOCKED", errorLog: "PR 提出失败：无法读取项目远端地址" };
  }
  const provider = createPrProvider(remote, getConfig());
  const info = parseRemote(remote);
  if (!info) {
    return {
      status: "BLOCKED",
      errorLog: `PR 提出失败（${provider.kind}）：无法解析远端 ${remote}`,
    };
  }
  const pr = await provider.createPr({
    owner: info.owner,
    repo: info.repo,
    head: `feature/${task.id}`,
    base: resolveMainBranch(projectPath),
    title: `${task.id} ${task.description.slice(0, 80)}`,
    body: `由 opc-agent dev-worker 自动提出。\n\n任务：${task.description}`,
  });
  if (pr.ok) return { status: "PR_SUBMITTED", prUrl: pr.url, errorLog: "" };
  return {
    status: pr.fatal ? "BLOCKED" : "DEV_ERROR",
    errorLog: `PR 提出失败（${provider.kind}）: ${pr.error}`,
  };
}
