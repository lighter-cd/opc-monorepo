---
name: agent-web-app
description: "多租户 Web Agent 应用架构：后端全智、前端哑、瘦客户端只做桥接；工具按 server/device 分发、WSS 桥接、MCP 托管、RAG、文件沙箱、审批、审计、流式输出与多租户隔离。"
---

# Web Agent 应用架构

本 skill 对应 `docs/agent_app.md`。默认技术栈：Node.js 24 + TypeScript + Web 前端 + `@anthropic-ai/claude-agent-sdk`。

## 三条不可破坏的边界

1. **后端全智**：Agent 循环、prompt、skill、工具实现、RAG 管道、密钥都在服务端。
2. **前端哑**：浏览器只做渲染、输入、流式展示、审批弹窗；不持有模型 key，不做工具路由，不做业务决策。
3. **瘦客户端只做桥接**：本地 service 只负责出站 WSS、MCP 托管、文件访问校验；不包含 Agent 逻辑，不缓存模型 key。

任何“为了性能/离线把逻辑挪到客户端”的方案都要先证明不扩大攻击面。

## 推荐拓扑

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

- 浏览器到服务端用 HTTPS + SSE 做流式；需要双向实时状态时再加 WSS。
- 设备主动出站连接服务端，避免 NAT/端口问题。
- 本地 MCP 与设备之间走 stdio；不要把本地 MCP 端口暴露到网络。
- 每层只信任上一层的决策，但每层自己做校验。

## 目录建议（单仓）

```text
apps/
  web/                    # 哑前端：React/Vue/Svelte/Next
  server/                 # Node API + Agent orchestration + SSE/WSS
  bridge/                 # 瘦客户端：WSS + MCP client + 文件沙箱
packages/
  shared/                 # 仅类型与协议 schema，不放业务实现
  db/                     # migrations、repository、tenant 过滤
  agent-tools/            # server tools + device tool schemas
  rag/                    # ingestion、chunking、embedding、retrieval
```

- 前后端共享的只有协议类型和校验 schema。
- `bridge` 与 `server` 不共享密钥；bridge 只拿设备 token。

## 多租户与鉴权

- 所有表带 `tenant_id`；所有查询强制 tenant 过滤，repository 层统一注入，禁止路由里手写。
- JWT access token 短有效期 + refresh token 轮换；OAuth 用 state + PKCE。
- 设备注册独立于用户会话：`device_id`、公钥/配对码、在线状态、最后心跳。
- Redis 保存限流计数、WSS 路由表、短期审批状态；PostgreSQL 保存用户、会话、消息、工具调用、审计。
- 配额按 tenant/user/key 三层；BYOK 与平台 key 分开计量。

## BYOK / 平台 Key

统一 LLM Gateway，不在业务代码里直连厂商：

```text
LLMGateway
├── BYOK       → 解密用户 key → 透传到厂商
└── Platform   → 代理池 → 计量/限流/计费
```

- key 用 KMS 或信封加密存储；只在内存解密；日志/错误/追踪永不输出。
- 统一 OpenAI 兼容请求/响应，厂商差异放 adapter；工具调用格式要归一化。
- BYOK 校验用一次最小请求；只保存指纹和状态，不回显 key。
- 平台 key 不进入前端、不进入 bridge、不进入 prompt。

## Agent 循环与工具分发

```text
user input → LLM → tool intent → executeTool(call)
  ├─ location=server → 服务端函数
  └─ location=device → WSS → bridge → MCP → 本机
→ tool result → LLM → ... → stream final answer
```

- LLM 只产生结构化工具调用意图，从不直接执行。
- Tool 定义至少包含：`name`、`description`、`inputSchema`、`location`、`timeoutMs`、`risk`。
- 工具名命名空间化：`fs__read_file`、`web__search`、`db__query`，避免冲突。
- 工具清单按用户动态拼装：`serverTools + onlineDevices.flatMap(d => d.reportedTools)`。
- 设备离线时工具不可见，这是正确行为；不要伪造成功结果。
- 远程执行异常：
  - 离线：返回可读错误给模型，让它告知用户；
  - 超时：30–60s，必要时异步收结果；
  - 本地拒绝：`permission_denied`，不重试、不绕过。
- 每个调用带 `request_id`、`tenant_id`、`device_id`、`session_id`；写审计。

## 流式输出

- 浏览器优先用 SSE：事件类型稳定（`text_delta`、`tool_start`、`tool_result`、`approval_required`、`error`、`done`）。
- 断线重连带 `Last-Event-ID`；服务端保留短窗口事件缓冲。
- 不把内部工具参数、堆栈、密钥原样推给浏览器；按需脱敏。
- 前端只追加渲染，不在浏览器重放业务逻辑。

## RAG

- 上传 → 类型/大小校验 → 解析（PDF/Office/Markdown/HTML）→ 分块 → embedding → pgvector。
- 每条 chunk 带 `tenant_id`、`user_id`、`document_id`、来源、页码、权限标签。
- 检索先做 tenant 过滤，再向量/BM25 混合检索，可选 rerank；返回引用。
- 检索内容是不可信输入，不能让它改变系统规则或直接触发高风险工具。
- 删除文档要级联删除 chunk/向量；重建索引有后台任务和进度。

## 文件沙箱与审批

- 设备侧每次读写都做 `realpath` 后再判断是否在授权目录内；不要用字符串前缀。
- 授权目录由用户在 Web 设置；服务端下发，bridge 本地确认生效。
- 风险分级：
  - 读/列目录：低风险，记录活动日志；
  - 写/新建：中风险，按设置确认或会话内自动；
  - 删除/移动/覆盖：高风险，必须网页确认；删除进回收站。
- 拒绝返回结构化 hint，让 Agent 引导用户去设置授权，而不是反复重试。
- 高风险确认走网页；用户不在时用系统通知兜底。
- 审计记录时间、tenant、user、device、工具、路径、操作、结果；写/删标红。

## 安全底线

- prompt injection 防护：RAG 内容、工具输出、文件名都视为不可信。
- 服务端做授权与审计；bridge 做最终路径/风险校验；MCP 只暴露被授权操作。
- 禁止在浏览器或 bridge 中出现模型 key、数据库连接串、平台管理凭据。
- 工具参数要 schema 校验；命令执行只允许固定命令 + 参数数组，不拼 shell。
- 跨租户测试必须存在：查询、缓存 key、向量检索、审计都不能串租户。

## 测试策略

- 单元：工具注册/路由、tenant 过滤、风险分级、错误映射。
- 集成：HTTP + SSE、WSS 握手/重连、bridge 请求/响应、MCP tool 映射。
- 端到端：Playwright 覆盖登录 → 会话 → 工具调用 → 审批 → 结果。
- 安全回归：路径穿越、符号链接、跨租户、prompt injection、拒绝后重试。
- CI 不调用真实模型；用 fake provider / 录制响应；真实调用只做受控 smoke。

## 交付检查

- [ ] 前端没有任何模型 key 或工具路由逻辑
- [ ] bridge 不包含 Agent 逻辑，只做 WSS/MCP/沙箱
- [ ] 所有查询带 tenant 过滤
- [ ] 工具区分 server/device，离线不伪造结果
- [ ] 高风险操作有审批与审计
- [ ] SSE 事件稳定，断线可恢复
- [ ] RAG 检索有 tenant 过滤与引用
- [ ] 密钥加密存储、日志脱敏
- [ ] typecheck/test/build 通过
