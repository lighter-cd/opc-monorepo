---
title: "Execution channels: headless, ACP, app-server and stream-json"
description: How the bridge starts a CLI, and how TUI, CLI, headless, ACP, app-server, resident stream-json and claudeStream differ.
sidebar:
  order: 4
---

If you have only used a TUI or a CLI directly, these terms can look like the same thing.  
They actually answer different questions:

- **TUI / CLI**: how a human interacts with the agent;
- **headless / ACP / app-server**: how the bridge starts the agent and exchanges messages;
- **stream-json**: a concrete Claude Code input/output format;
- **resident stream-json / claudeStream**: two internal ways the bridge uses Claude Code's stream-json.

---

## Summary

| Term | One-line explanation |
| --- | --- |
| **TUI** | The terminal UI you see; the bridge never drives it |
| **CLI** | Commands such as `opencode run` or `codebuddy -p`; this is what the bridge starts |
| **headless** | Run the CLI once, collect stdout/stderr and the final result; **no structured permission/form round-trip** |
| **ACP** | Agent Client Protocol: a programmatic session protocol supporting multi-turn, permissions and forms |
| **app-server** | Codex's own JSON-RPC server channel; not ACP, but also supports sessions and permission requests |
| **stream-json** | Claude Code's NDJSON input/output format; not a channel by itself |
| **resident stream-json** | A long-lived Claude Code process reused across turns in one conversation |
| **claudeStream** | A one-shot bidirectional stream-json channel used by the bridge in task mode |

---

## 1. The two modes you already know

### TUI

A TUI is the agent's own terminal interface:

```bash
opencode
codebuddy
```

It handles the screen, keyboard input, permission prompts and local session storage.

**The bridge does not start a TUI and does not simulate keystrokes.** Its job is to let a remote platform dispatch tasks, not to remote-control your terminal.

### CLI

A CLI is the non-interactive command from the same tool:

```bash
opencode run --format json "..."
codebuddy -p --output-format stream-json "..."
```

This is what the bridge actually starts.

TUI and CLI usually share local session storage, so the CLI can resume a TUI-created session by ID. That is a CLI feature, not TUI support in the bridge.

---

## 2. headless

**headless means running a CLI non-interactively once.**

Typical forms:

```bash
claude -p "prompt"
codex exec --json "prompt"
opencode run --format json "prompt"
codebuddy -p --output-format stream-json "prompt"
```

The bridge:

- starts a child process;
- passes the prompt / args;
- collects stdout and stderr;
- parses JSONL into `task_step`;
- reads the final result when the process exits;
- reports `task_log` and `task_status`.

### Why "headless cannot interact"

It does not mean "no output". It means:

> **There is no structured permission/form round-trip.**

In headless mode the bridge declares:

```ts
interactionKinds: []
```

If the CLI prints "allow this command?" on stderr, the bridge can only show it as a log line. It cannot turn it into an answerable `task_interaction_request`.

The CLI therefore either:

- follows its own non-interactive policy and declines;
- fails the task;
- or relies on flags such as `-y`, `--auto`, or `--dangerously-skip-permissions`.

So:

- headless can stream logs, steps and the final result;
- headless cannot send "allow once / allow for session / reject" choices to the hub.

---

## 3. ACP

**ACP = Agent Client Protocol.**

It is a programmatic session protocol between the bridge and the agent. It is not a terminal UI, and it is not simple stdout parsing.

The bridge's ACP adapter roughly does:

- `initialize`: capability negotiation;
- `session/new`: create a session;
- `session/prompt`: send one turn;
- `session/update`: receive streaming updates;
- `session/request_permission`: the agent asks for permission;
- `elicitation/create`: the agent asks for structured input;
- `session/load` / `session/resume`: reattach to an existing session.

Bridge capabilities:

| Dimension | ACP |
| --- | --- |
| Multi-turn | Yes, the agent owns the session |
| Permission requests | Yes, mapped to `task_interaction_request(kind=permission)` |
| Forms | Yes, mapped to `task_interaction_request(kind=form)` |
| Streaming | `agent_message_chunk` / `tool_call` |
| Continuation | `native-session` |

opencode and CodeBuddy both expose ACP:

```ts
// opencode
acp: { command: 'opencode', args: ['acp'] }

// CodeBuddy
acp: {
  command: 'codebuddy',
  args: ['--serve', '--acp', '--port', '0'],
  authEnv: 'CODEBUDDY_AUTH_TOKEN',
}
```

ACP is not "a remote TUI". It is an interface for programs; the agent does not draw a screen and the bridge does not parse ANSI output.

---

## 4. app-server

**app-server is Codex's own JSON-RPC service mode.**

It is neither ACP nor headless. For Codex, the bridge starts something like:

```bash
codex app-server
```

and exchanges JSON-RPC messages:

- `thread/resume`: resume a thread;
- `item/agentMessage/delta`: streaming text;
- `item/started` / `item/completed`: tool steps;
- permission requests: mapped to `task_interaction_request(kind=permission)`.

So Codex uses:

```text
headless or app-server
```

not headless or ACP.

---

## 5. stream-json

**stream-json is Claude Code's NDJSON input/output format.**

It is not a channel by itself; it is how Claude Code speaks over stdin/stdout:

```bash
claude -p \
  --input-format stream-json \
  --output-format stream-json \
  --verbose
```

Input is one JSON object per line:

```json
{"type":"user","message":{"role":"user","content":[{"type":"text","text":"..."}]}}
```

Output is NDJSON events such as `system`, `assistant` and `result`.

The bridge uses it in two ways.

### 5.1 resident stream-json

Used for Claude Code `sessionMode=conversation`.

Characteristics:

- one `claude` process per conversation;
- the first turn starts it; later `send_message` turns write user frames to the same stdin;
- avoids a cold start per turn;
- keeps the native session;
- currently uses `--permission-mode acceptEdits`; permissions are handled by the CLI, not by an ACP-style permission round-trip.

Code:

- `src/app/claude-resident.ts`
- `src/app/conversation.ts`

### 5.2 claudeStream

A one-shot bidirectional stream-json channel for Claude Code task mode.

The bridge selects it when:

```ts
claudeStream:
  Boolean(msg.prompt) &&
  msg.allowInteractive === true &&
  o.interactionEnabled === true &&
  msg.agentType === 'claude-code'
```

Characteristics:

- still `claude -p --input-format stream-json ...`;
- exits after one task;
- streams assistant messages and `tool_use`;
- currently uses `acceptEdits`, not a full permission/form channel.

Note: `allowInteractive` is used here as one of the gates for bidirectional stream-json, **but that does not mean Claude Code supports ACP-style interaction**.

Code:

- `src/adapters/claude-stream.ts`
- `launchClaudeStream` in `src/core/task-supervisor.ts`

---

## 6. Comparison

| Channel | Used by | Typical agents | Multi-turn | Structured permission/form | Selectable by bridge |
| --- | --- | --- | --- | --- | --- |
| TUI | Human | Any CLI with a TUI | Yes | Yes (in the terminal) | No, the bridge does not drive it |
| CLI / headless | Scripts, CI, bridge | All 12 adapters | Usually one-shot | No | Yes (`headless`) |
| ACP | bridge ↔ agent | opencode, CodeBuddy, Mimo, Kimi, Minimax, Trae, ... | Yes | Depends on the agent (see 6.1) | Yes (`acp-stdio`) |
| app-server | bridge ↔ Codex | Codex | Yes | permission only (no form) | No, internal |
| resident stream-json | bridge ↔ Claude Code | Claude Code | Yes | No (current implementation) | No, internal |
| claudeStream | bridge ↔ Claude Code | Claude Code | One-shot | No (current implementation) | No, internal |

"Selectable by bridge" means:

- `executionModes` declares `headless` and `acp-stdio`;
- `app-server`, `resident stream-json` and `claudeStream` are internal choices;
- `run_task` has **no** `executionMode` field, so the platform cannot select them directly.

---

## 6.1 Agent × mode × interaction matrix

The table below reflects the **bridge's current declarations and implementation**.  
"Declared" does not mean "always asks": whether an agent actually asks for permission/form depends on the agent itself.

| Agent (`agentType`) | headless | ACP | Internal channel | permission | form | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| `claude-code` | ✅ | ❌ | resident stream-json (conversation) / claudeStream (task) | ❌ | ❌ | No bridge-level permission/form round-trip today |
| `codebuddy-cli` | ✅ | ✅ | — | ✅ | ✅ | ACP needs `CODEBUDDY_AUTH_TOKEN` or a local login |
| `codex` | ✅ | ❌ | app-server | ✅ | ❌ | app-server maps permission only, no form |
| `ds-harness` | ✅ | ✅ | — | ❌ | ❌ | `acpInteractionKinds: []` |
| `agy` | ✅ | ✅ (>=1.5.9) | — | ❌ | ❌ | `acpInteractionKinds: []` |
| `opencode` | ✅ | ✅ | — | ✅ | ✅ | Default permissions + non-empty prompt usually use ACP |
| `mimo-code` | ✅ | ✅ | — | ✅ | ✅ | |
| `qoder-cli` | ✅ | ❌ | — | ❌ | ❌ | headless + `--resume` only |
| `grok-cli` | ✅ | ✅ | — | ✅ | ✅ | |
| `kimi-code` | ✅ | ✅ | — | ✅ | ✅ | |
| `minimax-code` | ✅ | ✅ | — | ✅ | ✅ | |
| `trae-cli` | ✅ | ✅ | — | ✅ | ✅ | |

### How to read it

- **headless has no structured interaction for any agent.**  
  The permission/form columns mean "the bridge can send the request to the hub and wait for an answer".
- **ACP permission/form** depends on `executionModes[].interactionKinds`:
  - `ds-harness` and `agy` declare `[]`, so even `allowInteractive=true` produces no options;
  - the other ACP agents declare `permission` + `form`.
- **Codex app-server** maps permission requests only; there is no form channel.
- **Claude resident / claudeStream** currently map no permission/form; they solve streaming and multi-turn, not interaction.
- **TUI** permission prompts still exist, but they belong to the terminal UI, not the bridge.

### Interaction kinds

| Kind | Shape | Hub UI |
| --- | --- | --- |
| `permission` | Options: allow once / allow for session / reject | Radio + submit |
| `form` | Fields described by `requestedSchema` | Form inputs |
| `auth-url` | Temporary URL | Not exposed in v1 |

`permission` / `form` also require:

- bridge `interaction_enabled = true`;
- `allowInteractive = true` when dispatching;
- not using `permissionMode=full` at the same time.

---

## 7. How the bridge chooses

### task mode

Simplified:

```text
full and no interaction requested
  → headless (full args)

else prompt non-empty and the agent has ACP and canRunAcp()
  → ACP

else agent is codex and prompt non-empty
  → app-server

else agent is claude-code and allowInteractive + interactionEnabled
  → claudeStream

else
  → headless
```

Key points:

- **`allowInteractive` is not the ACP switch.**
- opencode / CodeBuddy with default permissions and a non-empty prompt already use ACP;
- checking "allow interaction" only enables forwarding of ACP permission/form requests to the hub;
- when unchecked, ACP may still be used, but permission requests are declined/cancelled by the bridge.

### conversation mode

```text
full
  → headless + transcript replay

claude-code and not full
  → resident stream-json

else prompt non-empty and the agent has ACP and canRunAcp()
  → ACP

else codex
  → app-server

else
  → headless
```

---

## 8. Using it from the hub

### Want ACP permission/form interaction

- choose an ACP-capable agent (opencode, CodeBuddy, ...);
- use `default` permission mode;
- provide a prompt;
- check "allow interaction";
- set `interaction_enabled = true` on the bridge;
- for CodeBuddy, ensure ACP credentials are available.

### Want pure headless automation

- choose an agent without ACP; or
- use `permissionMode=full` (this changes permission semantics); or
- leave the prompt empty (only suitable for args-only tasks).

For opencode / CodeBuddy with default permissions and a non-empty prompt, the hub has **no separate switch to force headless**.

---

## 9. Relationship to TUI sessions

- TUI sessions are stored by the CLI itself;
- the CLI can resume a TUI session by session ID;
- the bridge only resumes native sessions it has captured;
- the bridge has no protocol to list all TUI sessions;
- `agent-bridge sessions list` lists the bridge's own `state.db` sessions, not the TUI session list.

---

## 10. Code map

| Topic | File |
| --- | --- |
| Channel selection (task) | `src/app/task-dispatch.ts` |
| Channel selection (conversation) | `src/app/conversation.ts` |
| ACP adapter | `src/adapters/acp-codebuddy.ts` |
| Claude bidirectional stream-json | `src/adapters/claude-stream.ts` |
| Claude resident stream-json | `src/app/claude-resident.ts` |
| Codex app-server | `src/core/task-supervisor.ts` |
| Execution mode declarations | `src/adapters/agent-adapters.ts` |
| Protocol types | `src/protocol.ts` |

---

## One-line memory aid

- **TUI**: the human interface.
- **CLI**: the process the bridge starts.
- **headless**: run the CLI once, with no structured questions.
- **ACP**: a programmatic session protocol with multi-turn and permission/form support.
- **app-server**: Codex's own programmatic session channel.
- **stream-json**: Claude Code's NDJSON format.
- **resident stream-json**: Claude Code multi-turn resident process.
- **claudeStream**: Claude Code one-shot bidirectional stream-json.
