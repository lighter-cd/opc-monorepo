/**
 * PR provider —— 统一的「提出 PR」抽象接口 + 按远端 host 选择的实现类。
 *
 * 之所以抽象：不同代码托管平台创建 PR 的接口与鉴权方式完全不同（本项目远端是 Gitee，
 * 而 gh CLI 只支持 GitHub），且还有自建 git 服务的场景。调用方（dev-worker）只依赖
 * `PrProvider` 接口，新增平台只需加一个实现类并在 `createPrProvider` 里注册。
 *
 * 失败分级由 `PrResult.fatal` 表达：
 *   - fatal=true  → 环境问题（无实现 / 未配令牌 / 鉴权失败），需人工介入 → 任务标 BLOCKED；
 *   - fatal=false → 其它失败（网络、超时、参数），可重派重试 → 任务标 DEV_ERROR（可重派）。
 */

import type { AppConfig } from "../config.ts";

export interface PrRequest {
  owner: string;
  repo: string;
  /** 源分支（feature/<taskId>）。 */
  head: string;
  /** 目标分支（主分支，默认 master）。 */
  base: string;
  title: string;
  body?: string;
}

export interface PrResult {
  ok: boolean;
  url?: string;
  number?: number;
  error?: string;
  /** true = 环境问题需人工处理（对应 BLOCKED），false = 可重试的软失败（对应 DEV_ERROR）。 */
  fatal?: boolean;
}

export interface PrProvider {
  /** 实现名，用于日志与诊断。 */
  readonly kind: string;
  createPr(req: PrRequest): Promise<PrResult>;
}

export interface RemoteInfo {
  host: string;
  owner: string;
  repo: string;
}

/** 解析远端地址（ssh `git@host:owner/repo.git` 或 https），取 host/owner/repo。 */
export function parseRemote(remoteUrl: string): RemoteInfo | null {
  const url = remoteUrl.trim();
  const ssh = /^git@([^:]+):(.+?)(?:\.git)?\/?$/.exec(url);
  if (ssh) {
    const parts = ssh[2].split("/");
    if (parts.length >= 2) {
      return { host: ssh[1], owner: parts[0], repo: parts[1] };
    }
  }
  const http = /^https?:\/\/([^/]+)\/(.+?)(?:\.git)?\/?$/.exec(url);
  if (http) {
    const parts = http[2].split("/");
    if (parts.length >= 2) {
      return { host: http[1], owner: parts[0], repo: parts[1] };
    }
  }
  return null;
}

/** 统一把平台返回码映射成 fatal 判定。 */
function fatalStatus(status: number): boolean {
  // 401/403 = 令牌无效或权限不足，重试无意义；404 多为仓库/分支不存在，同样需人工。
  return status === 401 || status === 403 || status === 404;
}

/** 各平台 JSON 里取 PR 编号与地址（字段名不同）。 */
function pickPr(json: Record<string, unknown>): { url?: string; number?: number } {
  const url =
    (json.html_url as string | undefined) ??
    (json.web_url as string | undefined) ??
    (json.url as string | undefined);
  const num = typeof json.number === "number" ? json.number : undefined;
  return { url, number: num };
}

/** 已存在同名 PR 时不算失败（视为已提出）。 */
function isAlreadyExists(msg: string): boolean {
  return /已经存在|已存在|already exists/i.test(msg);
}

abstract class BaseProvider implements PrProvider {
  abstract readonly kind: string;
  protected abstract endpoint(req: PrRequest): string;
  protected abstract headers(): Record<string, string>;
  protected abstract payload(req: PrRequest): Record<string, unknown>;

  async createPr(req: PrRequest): Promise<PrResult> {
    try {
      const res = await fetch(this.endpoint(req), {
        method: "POST",
        headers: { "content-type": "application/json", ...this.headers() },
        body: JSON.stringify(this.payload(req)),
      });
      const text = await res.text();
      let json: Record<string, unknown> = {};
      try {
        json = JSON.parse(text) as Record<string, unknown>;
      } catch {
        json = {};
      }
      if (!res.ok) {
        const msg =
          (json.message as string | undefined) ??
          (json.error as string | undefined) ??
          text.slice(0, 200);
        if (isAlreadyExists(msg)) return { ok: true };
        return { ok: false, error: `${this.kind} ${res.status}: ${msg}`, fatal: fatalStatus(res.status) };
      }
      return { ok: true, ...pickPr(json) };
    } catch (err) {
      // 网络/DNS/超时等：可重试的软失败。
      return {
        ok: false,
        error: `${this.kind} 请求异常: ${err instanceof Error ? err.message : String(err)}`,
        fatal: false,
      };
    }
  }
}

/** Gitee：v5 API，令牌走 query 参数 access_token。 */
export class GiteeProvider extends BaseProvider {
  readonly kind = "gitee";
  private readonly token: string;
  constructor(token: string) {
    super();
    this.token = token;
  }
  protected endpoint(req: PrRequest): string {
    return `https://gitee.com/api/v5/repos/${req.owner}/${req.repo}/pulls`;
  }
  protected headers(): Record<string, string> {
    return {};
  }
  protected payload(req: PrRequest): Record<string, unknown> {
    return {
      access_token: this.token,
      title: req.title,
      head: req.head,
      base: req.base,
      body: req.body ?? "",
    };
  }
}

/** GitHub：Bearer 令牌。 */
export class GitHubProvider extends BaseProvider {
  readonly kind = "github";
  private readonly token: string;
  constructor(token: string) {
    super();
    this.token = token;
  }
  protected endpoint(req: PrRequest): string {
    return `https://api.github.com/repos/${req.owner}/${req.repo}/pulls`;
  }
  protected headers(): Record<string, string> {
    return {
      authorization: `Bearer ${this.token}`,
      accept: "application/vnd.github+json",
    };
  }
  protected payload(req: PrRequest): Record<string, unknown> {
    return { title: req.title, head: req.head, base: req.base, body: req.body ?? "" };
  }
}

/** 自建 git 服务（Gitea 风格 API）：由 OPC_GIT_API_BASE + OPC_GIT_TOKEN 配置。 */
export class SelfHostedProvider extends BaseProvider {
  readonly kind = "self-hosted";
  private readonly apiBase: string;
  private readonly token: string;
  constructor(apiBase: string, token: string) {
    super();
    this.apiBase = apiBase;
    this.token = token;
  }
  protected endpoint(req: PrRequest): string {
    return `${this.apiBase.replace(/\/$/, "")}/api/v1/repos/${req.owner}/${req.repo}/pulls`;
  }
  protected headers(): Record<string, string> {
    return { authorization: `token ${this.token}` };
  }
  protected payload(req: PrRequest): Record<string, unknown> {
    return { title: req.title, head: req.head, base: req.base, body: req.body ?? "" };
  }
}

/** 兜底：无可用的实现/凭据。一律 fatal，提示人工配置。 */
export class MissingProvider implements PrProvider {
  readonly kind = "none";
  private readonly reason: string;
  constructor(reason: string) {
    this.reason = reason;
  }
  async createPr(): Promise<PrResult> {
    return { ok: false, error: this.reason, fatal: true };
  }
}

/**
 * 按远端 host 选择实现：gitee.com → GiteeProvider；github.com → GitHubProvider；
 * 其它（自建）→ 需要 OPC_GIT_API_BASE + OPC_GIT_TOKEN，否则 MissingProvider。
 */
export function createPrProvider(remoteUrl: string, cfg: AppConfig): PrProvider {
  const info = parseRemote(remoteUrl);
  if (!info) {
    return new MissingProvider(`无法解析远端地址: ${remoteUrl}`);
  }
  if (info.host.includes("gitee.com")) {
    return cfg.giteeToken
      ? new GiteeProvider(cfg.giteeToken)
      : new MissingProvider(
          `远端是 Gitee(${info.owner}/${info.repo})，但未配置 OPC_GITEE_TOKEN，无法创建 PR`,
        );
  }
  if (info.host.includes("github.com")) {
    return cfg.githubToken
      ? new GitHubProvider(cfg.githubToken)
      : new MissingProvider(
          `远端是 GitHub(${info.owner}/${info.repo})，但未配置 OPC_GITHUB_TOKEN，无法创建 PR`,
        );
  }
  if (cfg.gitApiBase && cfg.gitToken) {
    return new SelfHostedProvider(cfg.gitApiBase, cfg.gitToken);
  }
  return new MissingProvider(
    `自建 git 服务 ${info.host} 未配置 OPC_GIT_API_BASE / OPC_GIT_TOKEN，无法创建 PR`,
  );
}

// ───────────────────────────────────────────────────────────────────────────
// PR 审核（review）抽象：取 diff / 读取评论 / 回写评论。
// 与 PrProvider 平行，调用方是 pr-reviewer（codex）。失败分级同样用 fatal 表达。
// ───────────────────────────────────────────────────────────────────────────

export interface PrReviewResult {
  ok: boolean;
  error?: string;
  /** true = 环境问题需人工（对应 BLOCKED），false = 可重试软失败。 */
  fatal?: boolean;
}

export interface PrReviewProvider {
  readonly kind: string;
  /** 取 PR 的完整 diff（纯文本），用于交给 codex 审核。 */
  getPrDiff(prNumber: number): Promise<{ ok: boolean; diff?: string; error?: string; fatal?: boolean }>;
  /** 列出 PR 已有的会话评论（用于把历史审核意见带给下一轮）。 */
  listPrComments(prNumber: number): Promise<{
    ok: boolean;
    comments?: { body: string }[];
    error?: string;
    fatal?: boolean;
  }>;
  /** 把审核摘要作为评论回写到 PR（供人类查看）。 */
  postPrComment(prNumber: number, body: string): Promise<PrReviewResult>;
}

/** 从 PR 地址解析 PR 编号：https://gitee.com/owner/repo/pulls/123 → 123。 */
export function parsePrNumber(prUrl: string): number | null {
  const m = /\/pulls?\/(\d+)/.exec(prUrl);
  return m ? Number(m[1]) : null;
}

/** 兜底：无可用实现/凭据。 */
class MissingReviewProvider implements PrReviewProvider {
  readonly kind = "none";
  private readonly reason: string;
  constructor(reason: string) {
    this.reason = reason;
  }
  private fail(): PrReviewResult {
    return { ok: false, error: this.reason, fatal: true };
  }
  async getPrDiff(): Promise<{ ok: boolean; error?: string; fatal?: boolean }> {
    return this.fail();
  }
  async listPrComments(): Promise<{ ok: boolean; error?: string; fatal?: boolean }> {
    return this.fail();
  }
  async postPrComment(): Promise<PrReviewResult> {
    return this.fail();
  }
}

/** Gitee：v5 API，令牌走 query 参数 access_token（与 GiteeProvider 一致）。 */
class GiteeReviewProvider implements PrReviewProvider {
  readonly kind = "gitee";
  private readonly owner: string;
  private readonly repo: string;
  private readonly token: string;
  constructor(owner: string, repo: string, token: string) {
    this.owner = owner;
    this.repo = repo;
    this.token = token;
  }
  private base(): string {
    return `https://gitee.com/api/v5/repos/${this.owner}/${this.repo}`;
  }
  async getPrDiff(prNumber: number): Promise<{ ok: boolean; diff?: string; error?: string; fatal?: boolean }> {
    const url = `${this.base()}/pulls/${prNumber}.diff?access_token=${encodeURIComponent(this.token)}`;
    try {
      const res = await fetch(url);
      if (!res.ok) {
        return { ok: false, error: `gitee diff ${res.status}`, fatal: fatalStatus(res.status) };
      }
      return { ok: true, diff: await res.text() };
    } catch (err) {
      return { ok: false, error: `gitee diff 请求异常: ${String(err)}`, fatal: false };
    }
  }
  async listPrComments(prNumber: number): Promise<{
    ok: boolean;
    comments?: { body: string }[];
    error?: string;
    fatal?: boolean;
  }> {
    const url = `${this.base()}/pulls/${prNumber}/notes?access_token=${encodeURIComponent(this.token)}&per_page=100`;
    try {
      const res = await fetch(url);
      if (!res.ok) {
        return { ok: false, error: `gitee notes ${res.status}`, fatal: fatalStatus(res.status) };
      }
      const arr = (await res.json()) as Array<{ body?: string }>;
      return { ok: true, comments: arr.map((c) => ({ body: c.body ?? "" })) };
    } catch (err) {
      return { ok: false, error: `gitee notes 请求异常: ${String(err)}`, fatal: false };
    }
  }
  async postPrComment(prNumber: number, body: string): Promise<PrReviewResult> {
    const url = `${this.base()}/pulls/${prNumber}/notes`;
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ access_token: this.token, body }),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        return { ok: false, error: `gitee post note ${res.status}: ${text.slice(0, 200)}`, fatal: fatalStatus(res.status) };
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: `gitee post note 请求异常: ${String(err)}`, fatal: false };
    }
  }
}

/**
 * 按远端 host 选择审核实现（与 createPrProvider 平行）：gitee.com → GiteeReviewProvider；
 * 其它平台暂走 MissingReviewProvider（本项目远端为 Gitee）。
 */
export function createPrReviewProvider(remoteUrl: string, cfg: AppConfig): PrReviewProvider {
  const info = parseRemote(remoteUrl);
  if (!info) return new MissingReviewProvider(`无法解析远端地址: ${remoteUrl}`);
  if (info.host.includes("gitee.com")) {
    return cfg.giteeToken
      ? new GiteeReviewProvider(info.owner, info.repo, cfg.giteeToken)
      : new MissingReviewProvider(
          `远端是 Gitee(${info.owner}/${info.repo})，但未配置 OPC_GITEE_TOKEN，无法审核 PR`,
        );
  }
  return new MissingReviewProvider(
    `审核暂不支持平台 ${info.host}（当前仅 Gitee 实现）`,
  );
}
