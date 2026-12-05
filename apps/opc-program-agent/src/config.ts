import "dotenv/config";
import { join } from "node:path";
import { homedir } from "node:os";
import type { LogLevel } from "./utils/logger.ts";

const DEFAULT_BASE_URL = "https://api.deepseek.com/anthropic";
const DEFAULT_MODEL = "deepseek-v4-flash";

export interface AppConfig {
  authToken: string;
  baseUrl: string;
  model: string;
  /** Directory holding all runtime state (pipelines, rag, skills). */
  stateDir: string;
  logLevel: LogLevel;
  /** 飞书自定义机器人 webhook（可选）。未配置时通知降级为打印到 stdout。 */
  feishuWebhook?: string;
  /** 飞书机器人「签名校验」密钥（可选）。配置了才会对消息做 HMAC-SHA256 签名；
   *  未配置则发裸消息（兼容未开签名的机器人）。 */
  feishuSecret?: string;
  // ── PR provider 凭据（按远端 host 自动选择实现，见 src/tools/pr.ts）──
  /** Gitee 私人令牌（https://gitee.com/profile/personal_access_tokens）。 */
  giteeToken?: string;
  /** GitHub Personal Access Token（repo 权限）。 */
  githubToken?: string;
  /** 自建 git 服务（Gitea 等）的 API 根地址，如 https://git.example.com。 */
  gitApiBase?: string;
  /** 自建 git 服务的访问令牌（配合 gitApiBase 使用）。 */
  gitToken?: string;
  /** PR 审核器 codex 的 API base（可选）。默认 https://api.deepseek.com（Responses API）。
   *  codex 复用 DEEPSEEK_API_KEY / DEEPSEEK_MODEL，只是 BASE_URL 走 DeepSeek 的 OpenAI 兼容 Responses API。 */
  codexBaseUrl?: string;
}

let cached: AppConfig | null = null;

export function loadConfig(): AppConfig {
  if (!process.env.DEEPSEEK_API_KEY) {
    console.error(
      "Missing DEEPSEEK_API_KEY. Copy .env.example to .env and fill in your key " +
        "(https://platform.deepseek.com/api_keys).",
    );
    process.exit(1);
  }

  // Map DeepSeek vars to the env the Claude Agent SDK / Claude Code CLI expects.
  process.env.ANTHROPIC_AUTH_TOKEN ??= process.env.DEEPSEEK_API_KEY;
  process.env.ANTHROPIC_API_KEY ??= "";
  process.env.ANTHROPIC_BASE_URL ??=
    process.env.DEEPSEEK_BASE_URL ?? DEFAULT_BASE_URL;
  // 缺省模型权威来自项目 .env 的 DEEPSEEK_MODEL，而非继承的 ANTHROPIC_MODEL：
  // opc-agent 常作为 Claude Code 会话（如 claude_ds alias 注入
  // ANTHROPIC_MODEL=deepseek-v4-pro[1m]）的子进程运行，直接 ??= 会被外层
  // 会话模型劫持，导致 .env 配置失效。显式覆盖请用 CLI --model。
  process.env.ANTHROPIC_MODEL =
    process.env.DEEPSEEK_MODEL ?? process.env.ANTHROPIC_MODEL ?? DEFAULT_MODEL;

  // Disable Anthropic-only features that third-party providers reject.
  process.env.CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS ??= "1";
  process.env.DISABLE_PROMPT_CACHING ??= "1";

  // codex 复用 DeepSeek 凭据，但走 Responses API（BASE_URL 指向 https://api.deepseek.com），
  // 与 claude/deepseek 的 /anthropic 路径区分，避免同工具思路同质化。
  process.env.OPENAI_API_KEY ??= process.env.DEEPSEEK_API_KEY;
  process.env.OPENAI_BASE_URL ??= process.env.OPC_CODEX_BASE_URL || "https://api.deepseek.com";

  if (!cached) {
    const logLevel = (process.env.OPC_LOG_LEVEL ?? "info") as LogLevel;
    cached = {
      authToken: process.env.DEEPSEEK_API_KEY,
      baseUrl: process.env.ANTHROPIC_BASE_URL,
      model: process.env.ANTHROPIC_MODEL,
      stateDir:
        process.env.OPC_STATE_DIR ?? join(homedir(), ".opc-agent"),
      logLevel,
      feishuWebhook: process.env.OPC_FEISHU_WEBHOOK || undefined,
      feishuSecret: process.env.OPC_FEISHU_SECRET || undefined,
      giteeToken: process.env.OPC_GITEE_TOKEN || undefined,
      githubToken: process.env.OPC_GITHUB_TOKEN || undefined,
      gitApiBase: process.env.OPC_GIT_API_BASE || undefined,
      gitToken: process.env.OPC_GIT_TOKEN || undefined,
      codexBaseUrl: process.env.OPC_CODEX_BASE_URL || "https://api.deepseek.com",
    };
  }
  return cached;
}

/** Read-only config accessor — only valid after loadConfig() has run. */
export function getConfig(): AppConfig {
  if (!cached) return loadConfig();
  return cached;
}
