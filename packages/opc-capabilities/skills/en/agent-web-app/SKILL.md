---
name: agent-web-app
description: "Multi-tenant web agent architecture: server-side intelligence, a dumb frontend, and a thin client that only bridges. Covers server/device tool dispatch, WSS bridging, MCP hosting, RAG, file sandbox, approvals, audit, streaming and tenant isolation."
---

# Web agent application architecture

This skill follows `docs/agent_app.md`. Default stack: Node.js 24 + TypeScript + a web frontend + `@anthropic-ai/claude-agent-sdk`.

## Three non-negotiable boundaries

1. **Server-side intelligence**: the agent loop, prompts, skills, tool implementations, RAG pipeline and keys live on the server.
2. **Dumb frontend**: the browser only renders, captures input, shows streams and approval dialogs. No model keys, no tool routing, no business decisions.
3. **Thin client bridges only**: the local service handles outbound WSS, MCP hosting and file-access checks. No agent logic and no model keys.

Any "move logic to the client for performance/offline" proposal must first prove it does not widen the attack surface.

## Recommended topology

```text
Browser ──HTTPS/WSS──► Gateway (auth, rate limit, tenant)
                         │
                         ├─► Agent orchestration (Claude Agent SDK)
                         ├─► RAG service (pgvector + metadata DB)
                         └─► Session/approval/audit store (PostgreSQL, Redis)
                         ▲
                         │ outbound WSS
                    Thin client (local service)
                         │ stdio
                    MCP servers → local files
```

- Browser-to-server uses HTTPS + SSE for streaming; add WSS only for bidirectional live state.
- Devices connect outbound to the server, avoiding NAT and port issues.
- Local MCP talks to the device over stdio; never expose the local MCP port to the network.
- Each layer trusts the previous decision but validates on its own.

## Suggested monorepo layout

```text
apps/
  web/                    # dumb frontend: React/Vue/Svelte/Next
  server/                 # Node API + agent orchestration + SSE/WSS
  bridge/                 # thin client: WSS + MCP client + file sandbox
packages/
  shared/                 # protocol types and schemas only, no business logic
  db/                     # migrations, repositories, tenant filters
  agent-tools/            # server tools + device tool schemas
  rag/                    # ingestion, chunking, embedding, retrieval
```

- Frontend and backend share only protocol types and validation schemas.
- `bridge` and `server` do not share secrets; the bridge only holds a device token.

## Multi-tenancy and auth

- Every table carries `tenant_id`; every query filters by tenant. Inject this in the repository layer, never hand-write it per route.
- Short-lived JWT access tokens plus rotating refresh tokens; OAuth uses state + PKCE.
- Device registration is separate from user sessions: `device_id`, public key/pairing code, online state, last heartbeat.
- Redis holds rate-limit counters, WSS routing and short-lived approvals; PostgreSQL holds users, sessions, messages, tool calls and audit.
- Quotas apply per tenant/user/key; meter BYOK and platform keys separately.

## BYOK / platform keys

Use one LLM gateway; business code never calls providers directly:

```text
LLMGateway
├── BYOK       → decrypt the user's key → pass through to the provider
└── Platform   → proxy pool → metering / rate limit / billing
```

- Store keys with KMS or envelope encryption; decrypt only in memory; never log or trace them.
- Expose one OpenAI-compatible request/response surface and adapt provider differences; normalize tool-call formats.
- Validate a BYOK key with one minimal request; store only a fingerprint and status, never echo the key.
- Platform keys never reach the frontend, the bridge or the prompt.

## Agent loop and tool dispatch

```text
user input → LLM → tool intent → executeTool(call)
  ├─ location=server → server function
  └─ location=device → WSS → bridge → MCP → local machine
→ tool result → LLM → ... → stream final answer
```

- The LLM only emits structured tool intents; it never executes tools directly.
- A tool definition includes at least: `name`, `description`, `inputSchema`, `location`, `timeoutMs`, `risk`.
- Namespace tool names: `fs__read_file`, `web__search`, `db__query`.
- Build the tool list dynamically: `serverTools + onlineDevices.flatMap(d => d.reportedTools)`.
- Offline devices make their tools invisible; that is correct. Never fake success.
- Remote failures:
  - offline: return a readable error so the model can tell the user;
  - timeout: 30–60s, optionally collect the result asynchronously;
  - local denial: `permission_denied`, no retry, no bypass.
- Every call carries `request_id`, `tenant_id`, `device_id`, `session_id` and is audited.

## Streaming

- Prefer SSE to the browser with stable event types: `text_delta`, `tool_start`, `tool_result`, `approval_required`, `error`, `done`.
- Reconnect with `Last-Event-ID`; keep a short server-side event buffer.
- Do not stream raw tool arguments, stack traces or secrets; redact as needed.
- The frontend appends events only; it does not replay business logic.

## RAG

- Upload → type/size validation → parse (PDF/Office/Markdown/HTML) → chunk → embed → pgvector.
- Each chunk carries `tenant_id`, `user_id`, `document_id`, source, page and permission labels.
- Filter by tenant before vector/BM25 hybrid retrieval; rerank optionally; return citations.
- Retrieved content is untrusted input: it cannot change system rules or directly trigger high-risk tools.
- Deleting a document cascades to chunks/vectors; reindexing runs as a background job with progress.

## File sandbox and approvals

- On the device, resolve `realpath` before checking that a path is inside an authorized directory. Never compare string prefixes.
- The user manages authorized directories in the web UI; the server sends them and the bridge confirms locally.
- Risk tiers:
  - read/list: low risk, record activity;
  - write/create: medium risk, configurable confirmation or auto within the session;
  - delete/move/overwrite: high risk, web confirmation required; delete to trash.
- Denials return a structured hint so the agent guides the user to settings instead of retrying.
- Send high-risk confirmations to the web UI; fall back to a system notification when the user is away.
- Audit time, tenant, user, device, tool, path, operation and result; highlight writes/deletes.

## Security baseline

- Prompt-injection defense: treat RAG content, tool output and file names as untrusted.
- The server authorizes and audits; the bridge performs final path/risk checks; MCP exposes only authorized operations.
- No model keys, database connection strings or platform admin credentials in the browser or bridge.
- Validate tool arguments against schemas; command execution uses fixed commands plus argument arrays, never shell interpolation.
- Cross-tenant tests are mandatory: queries, cache keys, vector search and audit must never leak.

## Testing strategy

- Unit: tool registry/routing, tenant filters, risk tiers, error mapping.
- Integration: HTTP + SSE, WSS handshake/reconnect, bridge request/response, MCP tool mapping.
- End-to-end: Playwright covers login → session → tool call → approval → result.
- Security regression: path traversal, symlinks, cross-tenant, prompt injection, retry-after-denial.
- CI never calls a real model; use a fake provider or recorded responses. Real calls only in a controlled smoke test.

## Delivery checklist

- [ ] Frontend holds no model keys or tool-routing logic
- [ ] Bridge contains no agent logic; only WSS/MCP/sandbox
- [ ] Every query filters by tenant
- [ ] Tools distinguish server/device; offline never fakes a result
- [ ] High-risk operations have approval and audit
- [ ] SSE events are stable and reconnectable
- [ ] RAG retrieval filters by tenant and returns citations
- [ ] Keys are encrypted at rest and redacted in logs
- [ ] typecheck/test/build pass
