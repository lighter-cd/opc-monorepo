---
name: claude-agent-sdk
description: "Claude Agent SDK (@anthropic-ai/claude-agent-sdk) TypeScript integration: query streams, streaming input, permissions and canUseTool, MCP tools, skills, session resume, hooks, error handling and multi-tenant server integration."
---

# Claude Agent SDK (TypeScript) integration

Official package: `@anthropic-ai/claude-agent-sdk`. The SDK bundles a platform-specific Claude Code binary; a separate Claude Code install is usually unnecessary.

## Minimal call

```ts
import { query } from '@anthropic-ai/claude-agent-sdk';

for await (const message of query({
  prompt: 'Summarize this project entrypoint',
  options: {
    cwd: projectDir,
    maxTurns: 8,
    permissionMode: 'default',
  },
})) {
  if (message.type === 'system' && message.subtype === 'init') {
    // record session_id, model, tools, mcp_servers, skills
  }
  if (message.type === 'result') {
    if (message.subtype === 'success') console.log(message.result);
    else console.error(message.subtype);
  }
}
```

- `query()` returns an `AsyncGenerator<SDKMessage>` with methods such as `setPermissionMode()`, `interrupt()` and `mcpServerStatus()`.
- A single-shot `query()` can still throw after an error result; wrap the whole `for await` in `try/catch`.
- `query()` is a stateful agent session, not a stateless HTTP request.

## Streaming input (multi-turn)

```ts
async function* prompts() {
  yield { type: 'user', message: { role: 'user', content: 'Read the README first' } };
  yield { type: 'user', message: { role: 'user', content: 'Then suggest changes' } };
}

for await (const message of query({
  prompt: prompts(),
  options: { cwd: projectDir, maxTurns: 20 },
})) {
  // ...
}
```

- In a web server, use one `query()` per session; never mix users into one stream.
- Call `interrupt()` or `abortController.abort()` to stop mid-run.

## Key options

| Option | Purpose | Server guidance |
| --- | --- | --- |
| `cwd` | Working directory | One sandbox directory per session; never a global process cwd |
| `settingSources` | Load user/project/local settings | Include `'project'` for project skills; pass `[]` to disable user settings |
| `skills` | Allowed skills | `'all'` or exact names; no wildcards |
| `allowedTools` | Auto-approved tools | Only read-only/low-risk tools; MCP uses `mcp__server__*` |
| `disallowedTools` | Denied tools | Explicitly deny `Bash(rm *)` and similar |
| `permissionMode` | Permission mode | Use `default` or `dontAsk` in production; never `bypassPermissions` |
| `canUseTool` | Approval callback | Wire to web approvals; never retry after denial |
| `maxTurns` | Turn cap | Always set; prevents loops |
| `maxBudgetUsd` | Cost cap | Always set for multi-tenant |
| `mcpServers` | MCP config | stdio/http/sse/in-process |
| `hooks` | Lifecycle hooks | Audit and PreToolUse safety net |
| `env` | Child env | Build explicitly from `{ ...process.env, ... }`; never leak another tenant's keys |
| `model` | Model | Choose per tenant/plan |
| `systemPrompt` | System prompt | Preset + append or custom; never put secrets in it |

## Permission model

Order: hooks → deny rules → ask rules → permissionMode → allow rules → `canUseTool`.

- `allowedTools` auto-approves listed tools; it does not restrict others. Use `disallowedTools` to restrict.
- `canUseTool` only sees calls that earlier steps did not decide; allow-rule approvals never reach it.
- Never use `bypassPermissions` in production; it bypasses most confirmations.
- For unattended runs use `permissionMode: 'dontAsk'` with an explicit allowlist; anything else is denied.
- High-risk tools (file writes, deletes, command execution, external transfers) must always go through approval or a `PreToolUse` deny.
- `canUseTool` must return a structured allow/deny; denials include a reason the model can explain.

```ts
const options = {
  allowedTools: ['Read', 'Glob', 'Grep'],
  disallowedTools: ['Bash(rm *)'],
  permissionMode: 'dontAsk' as const,
};
```

## MCP tools

### External MCP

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

- Tool names are `mcp__<server>__<tool>`; dots/spaces in the server name become `_`.
- Use `mcp__server__*` to approve one server; never use an unanchored `*`.
- Connection status appears in the `init` message's `mcp_servers`; record and surface `failed`/`needs-auth`, and do not treat `pending` as failure.
- Default connection timeout is 30s; tune with `MCP_TIMEOUT` / `MCP_TOOL_TIMEOUT`.

### In-process SDK MCP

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
  prompt: 'Find the deployment docs',
  options: {
    mcpServers: { internal: server },
    allowedTools: ['mcp__internal__search_docs'],
  },
})) {
  // ...
}
```

- A `tool()` input schema must convert to JSON Schema; otherwise the tool is silently omitted (Node emits a process warning).
- Mark read-only tools `readOnlyHint: true`; explicitly mark destructive tools `destructiveHint: true`.
- Tool handlers validate args, enforce timeouts and map errors; never let an exception crash the process.

## Skills

- Skills are filesystem artifacts: `<cwd>/.claude/skills/<name>/SKILL.md` or `~/.claude/skills/`.
- Default `query()` loads user/project settings; if you set `settingSources` explicitly, include `'project'` to discover project skills.
- `skills: 'all'` enables everything; `skills: ['a', 'b']` allows exact names only; wildcards are rejected.
- Confirm loaded skills from the `init` message's `skills` array; `slash_commands` lists invocable commands.
- Never drop arbitrary user uploads into `.claude/skills`; skills are trusted prompt/code assets.

## Sessions

- `resume: sessionId` resumes; `continue: true` continues the latest; `forkSession: true` forks.
- `persistSession: false` disables disk persistence (use carefully; it affects resume).
- For multi-instance/multi-tenant use `sessionStore` to mirror transcripts into your own storage; default disk sessions are single-host.
- Bind session IDs to `tenant_id`/`user_id` and verify ownership before resuming.
- `listSessions`/`getSessionMessages`/`renameSession` manage local sessions; do not expose them directly to the browser in a multi-tenant server.

## Hooks and audit

- `PreToolUse` can deny or rewrite before execution; `PostToolUse` can record results.
- Hooks are not the only boundary: combine deny rules, permission mode and `canUseTool`.
- Audit at least: `tenant_id`, `user_id`, `session_id`, tool name, redacted argument digest, result status, duration.
- Do not write full prompts/file contents to audit by default; redact or sample per policy.

## Error handling

- Result messages include `success`, `error_max_turns`, `error_during_execution`, etc.; branch on subtype.
- A failed MCP server does not make `query()` throw; inspect the `init` message's `mcp_servers` status.
- For timeout/interrupt use `AbortController`; distinguish user cancel, budget exhaustion and model errors.
- Do not retry a thrown single-shot query forever; only bounded retries for idempotent work.
- Record SDK/Claude Code versions; run integration tests before upgrading.

## Server integration

- Give every session its own `cwd` (sandbox), never a shared process cwd.
- Isolate keys/env per tenant; build `env` explicitly so the child never inherits another tenant's variables.
- Set `CLAUDE_AGENT_SDK_CLIENT_APP` to identify your application.
- Concurrency: cap concurrent queries per user/tenant; queue or reject beyond the cap.
- Never bundle the SDK into the browser; it runs on the server only.
- Redact before streaming to the frontend; hide tool arguments and internal paths as needed.

## Testing

- Unit-test tool handlers, permission callbacks and error mapping without a real model.
- Integration-test with a fake provider or recorded message stream; verify SSE events, approvals and cancellation.
- Real-model smoke tests run only in a controlled scope and budget; CI skips them by default.
- Cover `error_max_turns`, MCP `failed`, no-retry-after-denial, abort and budget exhaustion.

## Anti-patterns

- `permissionMode: 'bypassPermissions'` in production;
- `ANTHROPIC_API_KEY` in the frontend, bridge or prompt;
- sharing one `query()`/`cwd` across users;
- omitting `maxTurns`/`maxBudgetUsd`;
- ignoring MCP/skills status in the `init` message;
- treating the SDK as a stateless HTTP client.
