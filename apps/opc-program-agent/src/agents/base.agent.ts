/**
 * Base class for all pipeline agents. Wraps the SDK query() call with
 * standard init, rendering, and result parsing.
 *
 * Pipeline agents (InitializerAgent, PlannerAgent, ...) are NOT the same
 * as SDK-level subagents (researcher/executor/cli/codex in src/agent.ts).
 * Each pipeline agent is a class that constructs a domain prompt and calls
 * query() itself — the SDK subagents remain available as tools the model
 * can invoke *inside* a pipeline agent's session.
 */

import { query, type SDKMessage, type PermissionMode, type AgentDefinition } from "@anthropic-ai/claude-agent-sdk";
import { createLogger, type Logger } from "../utils/logger.ts";
import { getConfig, type AppConfig } from "../config.ts";

export interface AgentRunOptions {
  prompt: string;
  systemPrompt?: string;
  allowedTools?: string[];
  permissionMode?: PermissionMode;
  maxTurns?: number;
  cwd?: string;
  /** SDK subagents available to the model during this agent's session. */
  agents?: Record<string, AgentDefinition>;
  quiet?: boolean;
  /** 续接的 session id（SDK options.resume）。同一 cwd 下才有效。 */
  resume?: string;
  /** 除 cwd 之外允许访问的目录（绝对路径）——用于让 agent 读到 .claude/skills 软链指向的 vendor 技能目录。 */
  additionalDirectories?: string[];
  /** 显式开启技能（'all' 或技能名列表）；省略时依赖 CLI 默认发现。 */
  skills?: "all" | string[];
  /** 进度心跳回调（每条消息触发一次），供执行进程刷新租约心跳以做存活/停滞判定。 */
  onHeartbeat?: () => void;
}

export interface AgentRunResult {
  ok: boolean;
  subtype: string;
  text: string;
  /** 末轮 assistant 文本（工具调用之外的自然语言）。轮数耗尽 / result 文本为空时仍可用于诊断。 */
  lastAssistantText: string;
  /** 本次会话 id（取自 SDK 消息的 session_id），可用于下轮 resume 续接。 */
  sessionId: string;
  numTurns: number;
  totalCostUsd: number;
  durationMs: number;
  errors: string[];
}

export abstract class BaseAgent {
  readonly name: string;
  protected readonly logger: Logger;
  protected readonly config: AppConfig;

  constructor(name: string) {
    this.name = name;
    this.config = getConfig();
    this.logger = createLogger({ level: this.config.logLevel }).child(name);
  }

  /** Every pipeline agent implements its phase logic here. */
  abstract run(...args: unknown[]): Promise<unknown>;

  /** Core SDK call shared by all agents. */
  protected async query(opts: AgentRunOptions): Promise<AgentRunResult> {
    const stream = query({
      prompt: opts.prompt,
      options: {
        // options.env REPLACES the subprocess env — spread process.env.
        env: { ...process.env },
        model: this.config.model,
        systemPrompt: opts.systemPrompt,
        allowedTools: opts.allowedTools,
        permissionMode: opts.permissionMode,
        maxTurns: opts.maxTurns,
        cwd: opts.cwd,
        agents: opts.agents,
        // 续接与访问范围：resume 让重跑沿用同一会话（须与 cwd 一致）；
        // additionalDirectories 放开 .claude/skills 软链指向的项目外目录。
        resume: opts.resume,
        additionalDirectories: opts.additionalDirectories,
        skills: opts.skills,
      },
    });

    const quiet = opts.quiet ?? false;
    let lastAssistantText = "";
    let sessionId = "";
    try {
      for await (const message of stream) {
        // 心跳：供执行进程刷新租约（存活/停滞判定）。
        opts.onHeartbeat?.();
        // init 与 result 两类消息都带 session_id（snake_case），捕获用于下轮 resume。
        const sid = (message as { session_id?: string }).session_id;
        if (sid) sessionId = sid;
        if (message.type === "assistant" && Array.isArray(message.message.content)) {
          // 抓取末轮 assistant 自然语言文本，用于「跑满轮数却 0 产出」等失败时定位。
          for (const block of message.message.content) {
            if (typeof block === "object" && block !== null && block.type === "text" && "text" in block) {
              const t = String((block as { text: string }).text).trim();
              if (t) lastAssistantText = t;
            }
          }
        }
        this.render(message, quiet);
        if (message.type === "result") {
          return {
            ok: !message.is_error,
            subtype: message.subtype,
            text: "result" in message ? message.result : "",
            lastAssistantText,
            sessionId,
            numTurns: message.num_turns,
            totalCostUsd: message.total_cost_usd,
            durationMs: message.duration_ms,
            errors: "errors" in message ? message.errors : [],
          };
        }
      }
    } catch (err) {
      this.logger.error(
        `query() stream failed: ${err instanceof Error ? err.message : err}`,
      );
      throw err;
    }
    throw new Error("Agent finished without emitting a result message");
  }

  /** Parse model output as JSON, retrying once with a corrective prompt. */
  protected async parseJSON<T>(raw: string, retryPrompt?: string, cwd?: string): Promise<T | null> {
    const tryParse = (text: string): T | null => {
      // Strip markdown code fences if present.
      const cleaned = text
        .replace(/^```(?:json)?\s*/i, "")
        .replace(/\s*```$/, "")
        .trim();
      try {
        return JSON.parse(cleaned) as T;
      } catch {
        return null;
      }
    };

    const direct = tryParse(raw);
    if (direct) return direct;

    if (retryPrompt) {
      const retry = await this.query({ prompt: `${retryPrompt}\n\nYour previous output was not valid JSON. Respond with ONLY the JSON object, no code fences, no commentary.`, cwd });
      if (retry.ok) {
        const retried = tryParse(retry.text);
        if (retried) return retried;
      }
    }
    return null;
  }

  private render(message: SDKMessage, quiet: boolean): void {
    if (quiet) return;
    switch (message.type) {
      case "system":
        if (message.subtype === "init") {
          this.logger.info(
            `session model=${message.model} cwd=${message.cwd} mode=${message.permissionMode}`,
          );
        }
        break;
      case "assistant": {
        if (message.error) this.logger.warn(`assistant error: ${message.error}`);
        const blocks = message.message.content;
        if (Array.isArray(blocks)) {
          for (const block of blocks) {
            if (typeof block === "object" && block !== null && "type" in block) {
              if (block.type === "text" && "text" in block) {
                this.logger.info(block.text);
              } else if (block.type === "tool_use") {
                const name = "name" in block ? String(block.name) : "?";
                const input = "input" in block ? block.input : {};
                this.logger.info(
                  `[tool_use] ${name} ${JSON.stringify(input).slice(0, 200)}`,
                );
              }
            }
          }
        }
        break;
      }
      case "user": {
        const blocks = message.message.content;
        if (Array.isArray(blocks)) {
          for (const block of blocks) {
            if (
              typeof block === "object" &&
              block !== null &&
              "type" in block &&
              block.type === "tool_result" &&
              "content" in block
            ) {
              const text =
                typeof block.content === "string"
                  ? block.content
                  : JSON.stringify(block.content);
              this.logger.info(`[tool_result] ${text.slice(0, 200)}`);
            }
          }
        }
        break;
      }
      default:
        break;
    }
  }
}
