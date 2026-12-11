---
name: claude-agent-sdk
description: "Claude Agent SDK（@anthropic-ai/claude-agent-sdk）TypeScript 集成规范：query 流、流式输入、权限与 canUseTool、MCP 工具、skills、会话恢复、hooks、错误处理和多租户服务端集成。"
---

# Claude Agent SDK（TypeScript）集成规范

官方包：`@anthropic-ai/claude-agent-sdk`。SDK 会捆绑对应平台的 Claude Code 二进制；通常不需要单独安装 Claude Code。

## 最小调用

```ts
import { query } from '@anthropic-ai/claude-agent-sdk';

for await (const message of query({
  prompt: '总结这个项目的入口',
  options: {
    cwd: projectDir,
    maxTurns: 8,
    permissionMode: 'default',
  },
})) {
  if (message.type === 'system' && message.subtype === 'init') {
    // 记录 session_id、model、tools、mcp_servers、skills
  }
  if (message.type === 'result') {
    if (message.subtype === 'success') console.log(message.result);
    else console.error(message.subtype);
  }
}
```

- `query()` 返回 `AsyncGenerator<SDKMessage>`，同时带 `setPermissionMode()`、`interrupt()`、`mcpServerStatus()` 等方法。
- 单次 `query()` 在错误结果后仍可能抛出；用 `try/catch` 包住整个 `for await`。
- 不要把 `query()` 当成同步请求；它是有状态的 Agent 会话。

## 流式输入（多轮）

```ts
async function* prompts() {
  yield { type: 'user', message: { role: 'user', content: '先读 README' } };
  yield { type: 'user', message: { role: 'user', content: '再给出修改建议' } };
}

for await (const message of query({
  prompt: prompts(),
  options: { cwd: projectDir, maxTurns: 20 },
})) {
  // ...
}
```

- Web 服务里每个会话一个 `query()`；不要把多个用户的输入塞进同一个流。
- 需要中途停止时调用 `interrupt()` 或 `abortController.abort()`。

## 关键 Options

| 选项 | 用途 | 服务端建议 |
| --- | --- | --- |
| `cwd` | 工作目录 | 每个会话独立目录/沙箱；不要用进程全局 cwd |
| `settingSources` | 加载 user/project/local 设置 | 需要项目 skills 时包含 `'project'`；不需要用户设置时显式传 `[]` |
| `skills` | 允许的 skills | `'all'` 或精确名称列表；不要用通配符 |
| `allowedTools` | 自动批准工具 | 只放只读/低风险工具；MCP 用 `mcp__server__*` |
| `disallowedTools` | 禁止工具 | 明确禁用 `Bash(rm *)` 等 |
| `permissionMode` | 权限模式 | 生产默认 `default` 或 `dontAsk`；禁止 `bypassPermissions` |
| `canUseTool` | 审批回调 | 接网页审批；拒绝后不重试 |
| `maxTurns` | 最大轮数 | 必设；防止死循环 |
| `maxBudgetUsd` | 成本上限 | 多租户必设 |
| `mcpServers` | MCP 配置 | stdio/http/sse/in-process |
| `hooks` | 生命周期钩子 | 审计、PreToolUse 兜底 |
| `env` | 子进程环境 | 显式传 `{ ...process.env, ... }`；不要泄漏其他租户 key |
| `model` | 模型 | 按租户/套餐选择 |
| `systemPrompt` | 系统提示 | 用 preset + append，或自定义；不要把密钥放进去 |

## 权限模型

评估顺序：hooks → deny 规则 → ask 规则 → permissionMode → allow 规则 → `canUseTool`。

- `allowedTools` 只自动批准列出的工具，不会限制其他工具；要限制用 `disallowedTools`。
- `canUseTool` 只处理前面没有决定的调用；被 allow 规则批准的不会进回调。
- 生产不要用 `bypassPermissions`；它会绕过大部分确认。
- 无人值守场景用 `permissionMode: 'dontAsk'` + 明确白名单，未批准即拒绝。
- 高风险工具（写文件、删除、执行命令、外部转账）应始终走审批回调或 `PreToolUse` 拒绝。
- `canUseTool` 的返回必须是结构化 allow/deny；拒绝要带原因，方便模型向用户解释。

```ts
const options = {
  allowedTools: ['Read', 'Glob', 'Grep'],
  disallowedTools: ['Bash(rm *)'],
  permissionMode: 'dontAsk' as const,
};
```

## MCP 工具

### 外部 MCP

```ts
const options = {
  mcpServers: {
    filesystem: {
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-filesystem', authorizedDir],
    },
    docs: {
      type: 'http' as const,
      url: 'https://example.com/mcp',
      headers: { Authorization: `Bearer ${process.env.DOCS_TOKEN}` },
    },
  },
  allowedTools: ['mcp__filesystem__read_file', 'mcp__docs__*'],
};
```

- 工具名格式：`mcp__<server>__<tool>`；server 名里的 `.`/空格会变成 `_`。
- 用 `mcp__server__*` 只批准某个 server，不要用未锚定的 `*`。
- 连接状态在 `init` 消息的 `mcp_servers` 里；`failed`/`needs-auth` 要记录并告知用户，`pending` 不一定是失败。
- 连接超时默认 30s；可用 `MCP_TIMEOUT` / `MCP_TOOL_TIMEOUT` 调整。

### 进程内 SDK MCP

```ts
import { createSdkMcpServer, query, tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';

const search = tool(
  'search_docs',
  'Search internal documentation',
  { query: z.string() },
  async ({ query }) => ({
    content: [{ type: 'text', text: `results for ${query}` }],
  }),
  { annotations: { readOnlyHint: true } },
);

const server = createSdkMcpServer({
  name: 'internal',
  version: '1.0.0',
  tools: [search],
});

for await (const message of query({
  prompt: '查一下部署文档',
  options: {
    mcpServers: { internal: server },
    allowedTools: ['mcp__internal__search_docs'],
  },
})) {
  // ...
}
```

- `tool()` 的 input schema 必须能转成 JSON Schema；否则该工具会被静默排除（Node 下会有 process warning）。
- 只读工具标 `readOnlyHint: true`；破坏性工具显式标 `destructiveHint: true`。
- 工具 handler 自己做参数校验、超时和错误映射；不要把异常直接抛成进程崩溃。

## Skills

- Skills 是文件系统产物：`<cwd>/.claude/skills/<name>/SKILL.md` 或 `~/.claude/skills/`。
- 默认 `query()` 会加载 user/project 设置；显式设置 `settingSources` 时，要包含 `'project'` 才能发现项目 skills。
- `skills: 'all'` 允许全部；`skills: ['a', 'b']` 只允许精确名称；不支持通配符。
- `init` 消息的 `skills` 数组可确认加载结果；`slash_commands` 包含可调用命令。
- 服务端不要把用户上传的任意文件直接放进 `.claude/skills`；skills 是受信任代码/提示资产。

## 会话

- `resume: sessionId` 恢复；`continue: true` 继续最近会话；`forkSession: true` 分叉。
- `persistSession: false` 禁止落盘（谨慎使用；会影响恢复）。
- 多实例/多租户建议用 `sessionStore` 把会话镜像到自己的存储；默认磁盘会话只适合单机。
- 会话 ID 必须和 `tenant_id`/`user_id` 绑定；恢复前做归属校验。
- `listSessions`/`getSessionMessages`/`renameSession` 等是本地会话管理 API；服务端多租户不要直接暴露给浏览器。

## Hooks 与审计

- `PreToolUse` 可在工具执行前拒绝或改写；`PostToolUse` 可记录结果。
- Hook 不是唯一安全边界：deny 规则、权限模式、`canUseTool` 都要配合。
- 审计至少记录：`tenant_id`、`user_id`、`session_id`、工具名、参数摘要（脱敏）、结果状态、耗时。
- 不要把完整 prompt/文件内容默认写审计；按合规要求脱敏或采样。

## 错误处理

- 结果消息：`success`、`error_max_turns`、`error_during_execution` 等；按 subtype 分支。
- MCP server 失败不会让 `query()` 抛错；要检查 `init` 的 `mcp_servers` 状态。
- 超时/中断：用 `AbortController`；区分用户取消、预算耗尽、模型错误。
- 单次查询抛错后不要无限重试；幂等工具才允许有限重试。
- 记录 SDK/Claude Code 版本；升级前跑集成测试。

## 服务端集成

- 每个会话独立 `cwd`（沙箱目录），不要共享进程 cwd。
- 每个租户独立 key/环境；`env` 显式构造，避免子进程继承其他租户变量。
- 设置 `CLAUDE_AGENT_SDK_CLIENT_APP` 标识自己的应用。
- 并发限制：每用户/每租户限制同时运行的 query 数；超出排队或拒绝。
- 不要把 SDK 放进浏览器 bundle；它只能在服务端运行。
- 流式输出到前端前做脱敏；工具参数和内部路径按需隐藏。

## 测试

- 单元测试工具 handler、权限回调、错误映射，不启动真实模型。
- 集成测试用 fake provider 或录制消息流；校验 SSE 事件、审批、取消。
- 真模型 smoke 只在小范围、受控预算下运行；CI 默认跳过。
- 覆盖：`error_max_turns`、MCP `failed`、拒绝后不重试、abort、预算耗尽。

## 禁止项

- `permissionMode: 'bypassPermissions'` 上生产；
- 把 `ANTHROPIC_API_KEY` 放进前端、bridge 或 prompt；
- 多用户共享一个 `query()`/`cwd`；
- 不设 `maxTurns`/`maxBudgetUsd`；
- 忽略 `init` 里的 MCP/skills 状态；
- 把 SDK 当无状态 HTTP 客户端使用。
