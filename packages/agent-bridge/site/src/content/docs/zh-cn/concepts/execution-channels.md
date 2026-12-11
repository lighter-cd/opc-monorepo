---
title: 执行通道：headless、ACP、app-server 与 stream-json
description: 解释 bridge 如何启动 CLI，以及 TUI、CLI、headless、ACP、app-server、resident stream-json、claudeStream 的区别。
sidebar:
  order: 4
---

如果你只用过 TUI 或直接在终端里运行 CLI，下面这些词看起来像是同一种东西。  
实际上它们回答的是不同层次的问题：

- **TUI / CLI**：用户怎么和 Agent 交互；
- **headless / ACP / app-server**：bridge 怎么启动 Agent、怎么收发消息；
- **stream-json**：Claude Code 的一种具体输入/输出格式；
- **resident stream-json / claudeStream**：bridge 内部对 Claude Code 的两种 stream-json 用法。

---

## 先给结论

| 术语 | 一句话解释 |
| --- | --- |
| **TUI** | 你在终端里看到的交互界面；bridge 不驱动 TUI |
| **CLI** | 在终端里执行 `opencode run`、`codebuddy -p` 等命令；bridge 启动的就是 CLI |
| **headless** | 一次性执行 CLI，拿 stdout/stderr 和最终结果；**没有结构化的权限/表单回问通道** |
| **ACP** | Agent Client Protocol：bridge 和 Agent 之间的程序化会话协议，支持多轮、权限、表单 |
| **app-server** | Codex 自己的 JSON-RPC 服务通道；不是 ACP，但同样支持会话与权限请求 |
| **stream-json** | Claude Code 的 NDJSON 输入/输出格式，不是一种独立通道 |
| **resident stream-json** | Claude Code 的常驻进程用法：一个 conversation 复用一个进程，多轮写 stdin |
| **claudeStream** | Claude Code 的一次性双向 stream-json 用法；bridge 在 task 模式下按条件选择 |

---

## 1. 你熟悉的两种方式

### TUI

TUI 是 Agent 自己提供的终端界面，例如：

```bash
opencode
codebuddy
```

它负责：

- 画界面；
- 接收键盘输入；
- 展示模型回复；
- 在本地弹出权限确认；
- 把会话写入 CLI 自己的存储。

**bridge 不启动 TUI，也不模拟键盘输入。**  
bridge 的目标是让远端平台下发任务，而不是远程操控你的终端界面。

### CLI

CLI 是同一批工具的非交互命令，例如：

```bash
opencode run --format json "..."
codebuddy -p --output-format stream-json "..."
```

bridge 实际启动的是这种 CLI 进程。

TUI 和 CLI 通常共享同一套本地会话存储，所以 CLI 可以按 session ID 继续 TUI 创建的会话；但这属于 CLI 自己的能力，不是 bridge 的 TUI 支持。

---

## 2. headless

**headless = 非交互地跑一次 CLI。**

典型形态：

```bash
claude -p "prompt"
codex exec --json "prompt"
opencode run --format json "prompt"
codebuddy -p --output-format stream-json "prompt"
```

bridge 会：

- 启动一个子进程；
- 把 prompt / args 交给 CLI；
- 收集 stdout / stderr；
- 解析 JSONL 产生 `task_step`；
- 在进程结束时拿最终结果；
- 通过 `task_log`、`task_status` 上行。

### 为什么说 headless 不能交互？

这里的“不能交互”不是“没有输出”，而是：

> **没有结构化的权限/表单回问通道。**

headless 模式下，bridge 的 `executionModes` 声明是：

```ts
interactionKinds: []
```

如果 CLI 在 stderr 打印一句“是否允许执行这个命令？”，bridge 只能把它当普通日志显示，**不能把它变成一个可回答的 `task_interaction_request`**。

结果通常是：

- CLI 按自己的非交互规则自动拒绝；
- 或者任务失败；
- 或者依赖 `-y` / `--auto` / `--dangerously-skip-permissions` 之类的自动批准参数。

所以：

- **headless 能流式输出日志、步骤、最终结果；**
- **headless 不能把“允许一次 / 本会话允许 / 拒绝”这类选择送到 hub。**

---

## 3. ACP

**ACP = Agent Client Protocol。**

它是 bridge 和 Agent 之间的程序化会话协议，不是终端界面，也不是简单的 stdout 解析。

bridge 的 ACP 适配器大致做这些事：

- `initialize`：协商能力；
- `session/new`：创建会话；
- `session/prompt`：发一轮 prompt；
- `session/update`：接收流式更新；
- `session/request_permission`：Agent 请求权限；
- `elicitation/create`：Agent 请求表单/结构化输入；
- `session/load` / `session/resume`：续接已有会话。

对应到 bridge 的能力：

| 维度 | ACP |
| --- | --- |
| 多轮 | 支持，Agent 持有 session |
| 权限请求 | 支持，映射为 `task_interaction_request(kind=permission)` |
| 表单 | 支持，映射为 `task_interaction_request(kind=form)` |
| 流式 | 支持 `agent_message_chunk` / `tool_call` |
| 续接 | `native-session` |

opencode 和 CodeBuddy 都有 ACP 入口：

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

**ACP 不是“TUI 的远程版”**。它是给程序用的协议；Agent 不会画界面，bridge 也不需要解析 ANSI 屏幕。

---

## 4. app-server

**app-server 是 Codex 自己的 JSON-RPC 服务模式。**

它不是 ACP，也不是 headless。bridge 对 Codex 会启动类似：

```bash
codex app-server
```

然后通过 JSON-RPC 收发：

- `thread/resume`：续接线程；
- `item/agentMessage/delta`：流式文本；
- `item/started` / `item/completed`：工具步骤；
- 权限请求：bridge 映射成 `task_interaction_request(kind=permission)`。

所以 Codex 的执行通道是：

```text
headless 或 app-server
```

而不是 headless 或 ACP。

---

## 5. stream-json

**stream-json 是 Claude Code 的一种 NDJSON 输入/输出格式。**

它本身不是“通道”，而是 Claude Code 在 stdin/stdout 上说话的方式：

```bash
claude -p \
  --input-format stream-json \
  --output-format stream-json \
  --verbose
```

输入是一行一个 JSON：

```json
{"type":"user","message":{"role":"user","content":[{"type":"text","text":"..."}]}}
```

输出是 `system` / `assistant` / `result` 等 NDJSON 事件。

bridge 对 Claude Code 有两种用法：

### 5.1 resident stream-json

**常驻 stream-json**，用于 `sessionMode=conversation` 的 Claude Code 会话。

特点：

- 一个 conversation 复用一个 `claude` 进程；
- 第一轮启动，后续 `send_message` 继续往同一个 stdin 写 user 帧；
- 避免每轮冷启动；
- 保留原生 session；
- 当前使用 `--permission-mode acceptEdits`，权限主要由 CLI 处理，不是 ACP 式的权限回问通道。

代码位置：

- `src/app/claude-resident.ts`
- `src/app/conversation.ts`

### 5.2 claudeStream

**一次性双向 stream-json**，用于 Claude Code 的 task 模式。

bridge 在以下条件会选它：

```ts
claudeStream:
  Boolean(msg.prompt) &&
  msg.allowInteractive === true &&
  o.interactionEnabled === true &&
  msg.agentType === 'claude-code'
```

特点：

- 仍然是 `claude -p --input-format stream-json ...`；
- 一轮任务结束后进程退出；
- 可以流式拿到 assistant 消息和 tool_use；
- 当前同样使用 `acceptEdits`，不是完整的权限/表单通道。

注意：这里 `allowInteractive` 被用作“开启双向 stream-json”的开关之一，**但这不等于 Claude Code 支持 ACP 式交互**。

代码位置：

- `src/adapters/claude-stream.ts`
- `src/core/task-supervisor.ts` 的 `launchClaudeStream`

---

## 6. 对照表

| 通道 | 谁在用 | 典型 Agent | 多轮 | 结构化权限/表单 | bridge 是否可直接选 |
| --- | --- | --- | --- | --- | --- |
| TUI | 人 | 所有带 TUI 的 CLI | 是 | 是（终端里） | 否，bridge 不驱动 |
| CLI / headless | 脚本、CI、bridge | 全部 12 个适配器 | 通常单轮 | 否 | 是（`headless`） |
| ACP | bridge ↔ Agent | opencode、CodeBuddy、Mimo、Kimi、Minimax、Trae 等 | 是 | 视 Agent（见 6.1） | 是（`acp-stdio`） |
| app-server | bridge ↔ Codex | Codex | 是 | permission（无 form） | 否，内部通道 |
| resident stream-json | bridge ↔ Claude Code | Claude Code | 是 | 否（当前实现） | 否，内部通道 |
| claudeStream | bridge ↔ Claude Code | Claude Code | 单轮 | 否（当前实现） | 否，内部通道 |

“bridge 是否可直接选”的意思是：

- `executionModes` 里会声明的模式：`headless`、`acp-stdio`；
- `app-server` / `resident stream-json` / `claudeStream` 是 bridge 内部自动选择的通道；
- `run_task` 协议里**没有** `executionMode` 字段，平台不能直接指定。

---

## 6.1 Agent × 模式 × 交互矩阵

下表按 **bridge 当前声明与实现** 整理。  
“声明了”不等于“每次都会问”：实际是否弹权限/表单，由 Agent 自己的行为决定。

| Agent (`agentType`) | headless | ACP | 内部通道 | permission | form | 说明 |
| --- | --- | --- | --- | --- | --- | --- |
| `claude-code` | ✅ | ❌ | resident stream-json（conversation） / claudeStream（task） | ❌ | ❌ | 当前没有 bridge 级权限/表单回问 |
| `codebuddy-cli` | ✅ | ✅ | — | ✅ | ✅ | ACP 需要 `CODEBUDDY_AUTH_TOKEN` 或本机登录态 |
| `codex` | ✅ | ❌ | app-server | ✅ | ❌ | app-server 只映射权限请求，不映射表单 |
| `ds-harness` | ✅ | ✅ | — | ❌ | ❌ | `acpInteractionKinds: []` |
| `agy` | ✅ | ✅（≥1.5.9） | — | ❌ | ❌ | `acpInteractionKinds: []` |
| `opencode` | ✅ | ✅ | — | ✅ | ✅ | 默认权限 + prompt 非空时通常走 ACP |
| `mimo-code` | ✅ | ✅ | — | ✅ | ✅ | |
| `qoder-cli` | ✅ | ❌ | — | ❌ | ❌ | 只有 headless + `--resume` |
| `grok-cli` | ✅ | ✅ | — | ✅ | ✅ | |
| `kimi-code` | ✅ | ✅ | — | ✅ | ✅ | |
| `minimax-code` | ✅ | ✅ | — | ✅ | ✅ | |
| `trae-cli` | ✅ | ✅ | — | ✅ | ✅ | |

### 怎么读这张表

- **headless 对所有 Agent 都没有结构化交互。**  
  表中的 permission/form 指的是“bridge 能把请求送到 hub 并等待回答”的通道。
- **ACP 的 permission/form** 取决于 `executionModes[].interactionKinds`：
  - `ds-harness`、`agy` 明确声明 `[]`，所以即使 `allowInteractive=true` 也不会有选项；
  - 其余 ACP Agent 默认声明 `permission` + `form`。
- **Codex 的 app-server** 只映射权限请求（`permission`），没有表单通道。
- **Claude 的 resident / claudeStream** 当前不映射 permission/form；它们解决的是流式输出和多轮常驻，不是交互。
- **TUI** 里的权限确认仍然存在，但那是终端自己的界面，不是 bridge 的交互通道。

### 交互种类

| 种类 | 形态 | hub 里的 UI |
| --- | --- | --- |
| `permission` | 一组选项：允许一次 / 本会话允许 / 拒绝 | 单选 + 提交 |
| `form` | `requestedSchema` 描述的字段 | 表单输入 |
| `auth-url` | 临时 URL | 第一版未开放响应 |

`permission` / `form` 还要求：

- bridge 配置 `interaction_enabled = true`；
- 下发时 `allowInteractive = true`；
- 不能同时使用 `permissionMode=full`。

---

## 7. bridge 实际怎么选

### task 模式

简化后的逻辑：

```text
full 且未要求交互
  → headless（full 参数）

否则 prompt 非空且 Agent 有 ACP 且 canRunAcp()
  → ACP

否则 Agent 是 codex 且 prompt 非空
  → app-server

否则 Agent 是 claude-code 且 allowInteractive + interactionEnabled
  → claudeStream

否则
  → headless
```

关键点：

- **`allowInteractive` 不是 ACP 开关。**
- opencode / CodeBuddy 在 default 权限 + prompt 非空时，本来就会走 ACP；
- 勾选“允许交互”只是让 ACP 的权限/表单请求转发到 hub；
- 不勾选时，ACP 仍可能被使用，但权限请求会被 bridge 自动拒绝/取消。

### conversation 模式

```text
full
  → headless + transcript replay

claude-code 且非 full
  → resident stream-json

否则 prompt 非空且 Agent 有 ACP 且 canRunAcp()
  → ACP

否则 codex
  → app-server

否则
  → headless
```

---

## 8. 在 hub 里怎么用

### 想要 ACP 权限/表单交互

- Agent 选支持 ACP 的工具（opencode / CodeBuddy 等）；
- 权限模式用 `default`；
- 填 prompt；
- 勾选“允许交互”；
- bridge 配置 `interaction_enabled = true`；
- 如果是 CodeBuddy，确保 ACP 凭据可用。

### 只想要 headless 自动化

- 选一个没有 ACP 的 Agent；或
- 使用 `permissionMode=full`（但会改变权限语义）；或
- 让 prompt 为空（通常只适合 args 型任务）。

对于 opencode / CodeBuddy，在 default + prompt 非空时，**hub 没有单独强制 headless 的开关**。

---

## 9. 和 TUI 会话的关系

- TUI 会话由 CLI 自己保存；
- CLI 可以用 session ID 继续 TUI 会话；
- bridge 只续接它自己捕获到的 native session；
- bridge 没有“列出 TUI 所有会话”的协议；
- `agent-bridge sessions list` 列的是 bridge 自己的 `state.db` 会话，不是 TUI 的会话列表。

---

## 10. 代码位置

| 内容 | 文件 |
| --- | --- |
| 通道选择（task） | `src/app/task-dispatch.ts` |
| 通道选择（conversation） | `src/app/conversation.ts` |
| ACP 适配器 | `src/adapters/acp-codebuddy.ts` |
| Claude 双向 stream-json | `src/adapters/claude-stream.ts` |
| Claude 常驻 stream-json | `src/app/claude-resident.ts` |
| Codex app-server | `src/core/task-supervisor.ts` |
| 执行模式声明 | `src/adapters/agent-adapters.ts` |
| 协议类型 | `src/protocol.ts` |

---

## 一句话记忆

- **TUI**：人用的界面。
- **CLI**：bridge 启动的进程。
- **headless**：一次性跑 CLI，没有结构化回问。
- **ACP**：程序化会话协议，支持多轮和权限/表单。
- **app-server**：Codex 自己的程序化会话通道。
- **stream-json**：Claude Code 的 NDJSON 格式。
- **resident stream-json**：Claude Code 多轮常驻进程。
- **claudeStream**：Claude Code 单轮双向 stream-json。
