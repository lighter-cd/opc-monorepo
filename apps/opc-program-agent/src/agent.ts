import {
  query,
  type SDKMessage,
  type PermissionMode,
  type AgentDefinition,
} from "@anthropic-ai/claude-agent-sdk";

// Built-in subagents that the model can invoke via the Agent tool.
export const DEFAULT_AGENTS: Record<string, AgentDefinition> = {
  researcher: {
    description: "搜索代码库、分析文件结构、查找模式。用于需要审查代码或理解项目架构的任务。",
    prompt: "你是一个代码库搜索专家。使用 Read、Grep、Glob 工具深入分析代码库，返回精确的发现。",
    tools: ["Read", "Grep", "Glob"],
  },
  executor: {
    description: "执行 shell 命令、运行构建脚本、安装依赖、操作文件系统。用于需要实际执行操作的任务。",
    prompt: "你是一个务实的执行者。高效完成指定的操作，报告执行结果和任何错误。",
    tools: ["Bash", "Read", "Edit"],
  },
  cli: {
    description:
      "启动独立的 Claude Code CLI 子进程执行重量级任务。" +
      "用于需要深度分析、大量代码修改、或复杂多步骤推理的任务。",
    prompt: [
      "通过 Bash 工具启动独立的 Claude Code CLI 子进程执行任务。",
      "",
      "调用命令（必须严格遵循）：",
      "  unset CLAUDECODE CLAUDE_CODE_CHILD_SESSION && claude -p \"任务\" \\",
      "    --bare \\",
      "    --output-format json \\",
      '    --allowedTools "Read,Glob,Grep,Bash(git *)"',
      "",
      "规则：",
      "- 必须 unset CLAUDECODE，否则 claude 拒绝启动（嵌套会话守卫）",
      "- 必须 --bare 跳过 hooks/CLAUDE.md，防止递归",
      "- 子进程工具只允许 Read/Glob/Grep/Bash(git *)，禁止嵌套调 claude",
      "- 将子进程输出原样作为你的结果返回",
    ].join("\n"),
    tools: ["Bash", "Read"],
  },
  codex: {
    description:
      "启动独立的 Codex CLI 子进程执行重量级任务。" +
      "用于需要深度分析、大量代码修改、或复杂多步骤推理的任务。",
    prompt: [
      "通过 Bash 工具启动独立的 Codex CLI 子进程执行任务。",
      "",
      "调用命令（必须严格遵循）：",
      '  unset CLAUDECODE && codex exec -s workspace-write --skip-git-repo-check --ephemeral "任务"',
      "",
      "规则：",
      "- -s 沙箱模式：workspace-write 允许修改工作区文件；纯只读分析用 read-only",
      "- --ephemeral 不持久化会话文件，防止积累磁盘数据",
      "- --skip-git-repo-check 允许在非 git 目录运行",
      "- 将子进程输出原样作为你的结果返回",
    ].join("\n"),
    tools: ["Bash", "Read"],
  },
};

export interface AgentOptions {
  prompt: string;
  model?: string;
  systemPrompt?: string;
  allowedTools?: string[];
  permissionMode?: PermissionMode;
  maxTurns?: number;
  cwd?: string;
  quiet?: boolean;
  /** 是否启用内置子代理（researcher + executor），默认 true */
  agents?: boolean;
  /** 是否启用 cli 子代理（Bash 调 Claude Code CLI），默认 false */
  bareCli?: boolean;
  /** 是否启用 codex 子代理（Bash 调 Codex CLI），默认 false */
  codexCli?: boolean;
}

export interface AgentResult {
  ok: boolean;
  subtype: string;
  result: string;
  numTurns: number;
  totalCostUsd: number;
  durationMs: number;
  errors: string[];
}

export async function runAgent(opts: AgentOptions): Promise<AgentResult> {
  const stream = query({
    prompt: opts.prompt,
    options: {
      // REQUIRED: options.env REPLACES the subprocess env — spread process.env.
      env: { ...process.env },
      model: opts.model,
      systemPrompt: opts.systemPrompt,
      allowedTools: opts.allowedTools,
      permissionMode: opts.permissionMode,
      maxTurns: opts.maxTurns,
      cwd: opts.cwd,
      agents: (() => {
        if (opts.agents === false) return undefined;
        const selected: Record<string, AgentDefinition> = {
          researcher: DEFAULT_AGENTS.researcher,
          executor: DEFAULT_AGENTS.executor,
        };
        if (opts.bareCli) selected.cli = DEFAULT_AGENTS.cli;
        if (opts.codexCli) selected.codex = DEFAULT_AGENTS.codex;
        return selected;
      })(),
    },
  });

  try {
    for await (const message of stream) {
      render(message, opts.quiet ?? false);
      if (message.type === "result") {
        return {
          ok: !message.is_error,
          subtype: message.subtype,
          result: "result" in message ? message.result : "",
          numTurns: message.num_turns,
          totalCostUsd: message.total_cost_usd,
          durationMs: message.duration_ms,
          errors: "errors" in message ? message.errors : [],
        };
      }
    }
  } catch (err) {
    console.error(
      `[agent] stream failed: ${err instanceof Error ? err.message : err}`,
    );
    throw err;
  }
  throw new Error("Agent finished without emitting a result message");
}

function render(message: SDKMessage, quiet: boolean): void {
  switch (message.type) {
    case "system": {
      if (message.subtype === "init" && !quiet) {
        console.log(
          `[session] model=${message.model} cwd=${message.cwd} mode=${message.permissionMode}`,
        );
      }
      break;
    }
    case "assistant": {
      if (message.error && !quiet) {
        console.warn(`[assistant error] ${message.error}`);
      }
      if (!quiet) {
        const blocks = message.message.content;
        if (Array.isArray(blocks)) {
          for (const block of blocks) {
            if (
              typeof block === "object" &&
              block !== null &&
              "type" in block
            ) {
              if (block.type === "text" && "text" in block) {
                console.log(block.text);
              } else if (block.type === "tool_use") {
                const name = "name" in block ? String(block.name) : "?";
                const input = "input" in block ? block.input : {};
                console.log(
                  `[tool_use] ${name} ${JSON.stringify(input).slice(0, 200)}`,
                );
              }
            }
          }
        }
      }
      break;
    }
    case "user": {
      if (!quiet) {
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
              console.log(`[tool_result] ${text.slice(0, 200)}`);
            }
          }
        }
      }
      break;
    }
    case "result": {
      // Handled by caller.
      break;
    }
  }
}
