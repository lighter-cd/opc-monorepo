# ACP 交互 + Hub 响应 UI 实施计划

> 状态：**实现中（M1–M3 完成，M4 手工验收待做）**  
> 创建：2026-12-10  
> 更新：2026-12-10  
> 范围：`apps/opc-hub` 为主；**不修改 agent-bridge 线协议**  
> 关联协议：`packages/agent-bridge/contracts/asyncapi-3.0.yaml` 中的  
> `task_interaction_request` / `task_interaction_response` / `task_interaction_result`

---

## 1. 目标

让 hub 任务详情页能够：

1. 接收并展示 ACP 交互请求：
   - `permission`：权限选项
   - `form`：结构化表单
2. 向 bridge 回复 `task_interaction_response`；
3. 实时展示 bridge 的 `task_interaction_result`；
4. 正确处理过期、重复、冲突、离线、无效响应等边界；
5. 在下发任务时前置校验交互能力，避免“下发后没有任何交互”的静默失败。

---

## 2. 非目标（第一版不做）

- `auth-url` 交互的完整响应 UI  
  当前 bridge 没有实际产生 auth-url 交互的入口；URL 还需通过 `get_interaction_url` 从内存 vault 获取，不能落 SQLite/事件表，单独二期设计。
- 全局“待处理交互”收件箱  
  第一版只做任务详情页。
- bridge `require_service_token = true` 的 hub 凭据方案  
  hub 现有 cancel/sync 等命令也不携带 service token；按 bridge 默认 `false` 落地。
- 修改 bridge 的交互协议或状态机。  
  bridge 侧已有完整实现，本计划只接 hub。

---

## 3. 关键约束

### 3.1 headless 不产生交互

`packages/agent-bridge/src/adapters/agent-adapters.ts` 中：

```ts
mode: 'headless'
interactionKinds: []
```

只有 ACP 等通道会声明 `permission/form`。因此：

- 想看到选项，必须使用支持交互的执行通道；
- hub 下发时应提示“交互需要 ACP / 非 headless”。

### 3.2 交互生效条件

必须同时满足：

- bridge 配置 `interaction_enabled = true`
- hub 下发 `allowInteractive = true`
- Agent 在 bridge 侧走支持交互的通道
- `interaction_timeout_ms` / `max_interactions_per_task` 未超限

### 3.3 full 与交互互斥

当前 bridge 在 `full + allowInteractive` 时会选择 ACP，随后以
`permission_mode_unsupported` 拒绝。因此 hub 侧直接禁止：

```text
permissionMode = full  +  allowInteractive = true
```

不能下发后才失败。

### 3.4 交互结果是异步的

hub 发 `task_interaction_response` 后，bridge 异步回 `task_interaction_result`。  
HTTP 只能返回 `202 已下发`，不能假装 `accepted`。

### 3.5 “无效响应”可能仍可重试

bridge 的某些失败会返回：

```text
state = failed
requestState = pending
```

例如 optionId 不合法。此时交互仍然可响应，hub 不能用 `state=failed` 永久锁死。

---

## 4. 已确认决策

| 决策 | 结论 |
| --- | --- |
| 第一版范围 | `permission` + `form`，不含 `auth-url` |
| 交互入口 | 任务详情页，不做全局收件箱 |
| `full + allowInteractive` | hub 直接禁止 |
| bridge service token | 第一版按默认 `false`，不处理 |
| 协议变更 | 不需要，复用 `task_interaction_response` |

---

## 5. 服务端方案

### 5.1 数据模型

文件：`apps/opc-hub/src/store/database.ts`

`interactions` 表新增字段：

```text
request_state   TEXT
response_status TEXT
error_code      TEXT
result_seq      INTEGER
```

用现有 `ensureColumn()` 做兼容迁移，不重建表。

`InteractionRecord` / `interactionFromRow` / `saveInteraction` 同步扩展。

### 5.2 Ingest

文件：`apps/opc-hub/src/services/ingest.ts`

`task_interaction_request`：

- `state = 'pending'`
- `requestState = 'pending'`
- `responseStatus = null`
- `errorCode = null`
- 保存 `kind` / `payload` / `expiresAt`

`task_interaction_result`：

- 保留原有 `kind` / `payload` / `createdAt`
- 更新 `state` / `requestState` / `responseStatus` / `errorCode` / `resultSeq`
- `result` 只保存安全摘要 `resolution`
- **不保存 Form 原始内容**

### 5.3 TaskService

文件：`apps/opc-hub/src/services/tasks.ts`

新增：

```ts
respondInteraction(input: {
  taskId: string;
  requestId: string;
  state: 'accepted' | 'declined' | 'cancelled';
  payload?: { optionId?: string; content?: Record<string, unknown> };
  responseId?: string;
  respondedBy?: string;
}): { responseId: string }
```

流程：

1. task 不存在 → `404 not_found`
2. interaction 不存在或不属于该 task → `404 not_found`
3. task 已终态 → `409 conflict`
4. 设备离线 → `409 device_offline`
5. `requestState` 已终态 → `409 conflict`
6. 参数校验：
   - `permission + accepted`：必须有 `payload.optionId`
   - `form + accepted`：`payload.content` 必须是对象
   - `declined/cancelled`：payload 可省略
7. 生成或复用 `responseId`（`rs_...`）
8. 发送 `TaskInteractionResponseCommand`
9. 返回 `{ responseId }`

不修改 hub 本地 interaction 状态；最终以 bridge result 为准。

### 5.4 HTTP 路由

文件：`apps/opc-hub/src/http/routes/dashboard.ts`

```http
POST /api/tasks/:taskId/interactions/:requestId/respond
```

Permission 请求：

```json
{
  "state": "accepted",
  "payload": { "optionId": "accept" },
  "responseId": "rs_xxx"
}
```

Form 请求：

```json
{
  "state": "accepted",
  "payload": { "content": { "env": "prod" } },
  "responseId": "rs_xxx"
}
```

响应：

```json
{ "ok": true, "responseId": "rs_xxx" }
```

状态码：

- `202` 已下发给 bridge
- `400` 参数非法
- `404` task / interaction 不存在
- `409` 设备离线、交互已结束、task 已终态

### 5.5 下发任务校验

文件：`apps/opc-hub/src/services/tasks.ts`

当 `allowInteractive = true` 时校验：

- 设备声明 `task-interaction`
- `device.execution.interactionEnabled === true`
- `permissionMode !== 'full'`
- `prompt` 非空（否则 bridge 不会走 ACP）

不满足 → 受控错误，不下发。

---

## 6. 前端方案

### 6.1 API 与类型

文件：

- `apps/opc-hub/src/web/api.ts`
- `apps/opc-hub/src/web/types.ts`

新增：

```ts
respondInteraction(taskId, requestId, input)
```

`Interaction` 增加：

- `requestState`
- `responseStatus`
- `errorCode`
- `resultSeq`

### 6.2 任务详情页

文件：`apps/opc-hub/src/web/main.ts`

- 交互面板从只读 JSON 改为可交互面板；
- 面板容器放进 `TaskView`，支持局部刷新；
- 监听 SSE `interaction` 事件：
  - 当前任务匹配 → 重新拉取 `api.task(taskId)`
  - 只重渲染交互面板，不整页刷新；
- 根据 `requestState` 决定操作区：
  - `pending`：可操作
  - `submitting`：等待 bridge 确认
  - `resolved/expired/cancelled/failed`：只读
  - `state=failed + requestState=pending`：显示错误并允许重试

### 6.3 Permission UI

从 `payload.options` 渲染：

- 显示 `name`（缺省显示 `optionId`）
- 显示 `kind`
- `allow_always` / `allow_persistent` 增加“可能被记住”的提示
- options 为空或畸形时不提供“提交选择”
- 操作：
  - “提交选择” → `accepted + optionId`
  - “拒绝” → `declined`
  - “取消” → `cancelled`
- 原始 JSON 放 `<details>`，默认折叠

注意：`accepted` 表示“选择了一个 option”，不等于“允许”。

### 6.4 Form UI

从 `payload.requestedSchema` 渲染扁平字段：

- `string` → input
- `number` / `integer` → number input
- `boolean` → checkbox
- `enum` → select
- `description` → hint
- `default` → 初始值
- `array` / `object` → JSON textarea

提交：

```json
{ "state": "accepted", "payload": { "content": { ... } } }
```

规则：

- 必填缺失 / 类型不匹配：前端阻止提交；
- secret-like 字段（token/secret/password/api_key 等）：禁用 accept，提示 bridge 会拒绝；
- Form 内容只存在内存，不写 hub DB、不写日志。

### 6.5 下发弹窗

文件：`apps/opc-hub/src/web/main.ts`

- `allowInteractive` 默认关闭；
- 缺少 `task-interaction` 或 `interactionEnabled=false` 时禁用并提示原因；
- 勾选交互后：
  - `permissionMode` 切到 `default` 并禁用 `full`
  - 提示“交互需要 ACP，headless 不会产生选项”
- 选择 `full` 时取消/禁用交互。

### 6.6 交互状态提示

- `expiresAt` 过期 → 禁用操作
- `responseStatus=invalid` → 显示 `errorCode`
- `resolved` → 显示最终选择/结果摘要
- `failed` → 显示失败原因，禁止再提交
- 按 `resultSeq` 防止旧结果覆盖新结果

---

## 7. 文件清单

### 服务端

- [x] `src/store/database.ts`：交互字段 + `getInteraction`
- [x] `src/services/ingest.ts`：request/result 字段落库
- [x] `src/services/tasks.ts`：`respondInteraction` + 下发校验 + 响应输入类型
- [x] `src/http/routes/dashboard.ts`：响应路由
- [x] 复用 `src/protocol/types.ts` 中已有的 `TaskInteractionResponseCommand`

### 前端

- [x] `src/web/types.ts`：Interaction 扩展 + `InteractionResponseInput`
- [x] `src/web/api.ts`：respond API
- [x] `src/web/interaction.ts`：permission/form 纯函数
- [x] `src/web/main.ts`：交互面板、SSE、下发弹窗
- [x] `public/styles.css`：交互表单样式

### 测试与文档

- [x] `test/interactions.test.ts`
- [x] `test/web-interaction.test.ts`
- [x] `docs/protocol-coverage.md`
- [x] `README.md`

---

## 8. 里程碑

### M1：服务端契约与状态

- [x] 扩展 interactions 表与记录类型
- [x] ingest 写入 `requestState/responseStatus/errorCode/resultSeq`
- [x] TaskService `respondInteraction`
- [x] HTTP 路由
- [x] 下发任务交互能力校验
- [x] 服务端集成测试

**验收：** 用假 bridge 完成一次 permission 请求 → hub 响应 → bridge 收到命令 → result 回写。

### M2：任务详情页交互

- [x] 交互面板状态化
- [x] SSE `interaction` 实时刷新
- [x] Permission 选项与提交
- [x] 错误/过期/重试状态
- [x] 前端纯函数测试

**验收：** 页面能看到选项并成功提交，bridge result 后界面自动更新。

### M3：Form 与下发 gating

- [x] Form schema 渲染与校验
- [x] secret 字段保护
- [x] 下发弹窗 `allowInteractive` gating
- [x] `full + allowInteractive` 前后端双重禁止

**验收：** Form 可提交；错误的权限组合无法下发。

### M4：文档与手工验收

- [x] 更新 `protocol-coverage.md`
- [x] 更新 `README.md`
- [ ] 手工验证真实 bridge + ACP Agent
- [x] 运行 `typecheck` / `test` / `build`

---

## 9. 手工验证步骤

1. bridge 配置：

```toml
interaction_enabled = true
interaction_timeout_ms = 900000
max_interactions_per_task = 16
```

2. 启动 hub 与 bridge，确保设备在线且声明：

```text
task-interaction
```

3. 使用支持 ACP 的 Agent（opencode / CodeBuddy）下发任务：

```text
allowInteractive = true
permissionMode = default
prompt = 触发一次需要权限确认的操作
```

4. 预期：

- 任务状态进入 `waiting_interaction`
- hub 任务详情出现交互选项
- 提交后 bridge 收到 `task_interaction_response`
- 任务继续，`task_interaction_result` 更新界面
- 超时/拒绝/冲突都有可见反馈

---

## 10. 验收标准

- [x] hub 可展示 permission 选项和 form 字段（代码 + 前端纯函数测试）
- [x] hub 可提交 `accepted/declined/cancelled`（服务端集成测试）
- [x] bridge 实际收到 `task_interaction_response`（假 bridge 集成测试；真实 bridge 待手工）
- [x] result 实时更新，无需刷新页面（SSE 接线；真实 UI 待手工）
- [x] 过期/无效/冲突/离线有明确提示
- [x] Form 内容不落库、不写日志
- [x] `full + allowInteractive` 无法下发
- [x] 无 `task-interaction` / `interactionEnabled=false` 时无法误开交互
- [x] `npm run typecheck`、`npm test`、`npm run build` 通过
- [ ] 真实 bridge + ACP Agent 手工验收（M4 剩余项）

---

## 11. 进度记录

> 规则：每完成一个里程碑，更新本表并勾选对应任务；未验证的内容不标记完成。

| 日期 | 阶段 | 状态 | 备注 |
| --- | --- | --- | --- |
| 2026-12-10 | 计划确认 | 完成 | 四项默认决策已确认 |
| 2026-12-10 | 计划文档 | 完成 | 本文档创建 |
| 2026-12-10 | M1 服务端 | 完成 | store/ingest/TaskService/HTTP/下发校验 + 9 个集成测试 |
| 2026-12-10 | M2 任务详情交互 | 完成 | 交互面板、SSE、permission、错误/过期/重试 + 纯函数测试 |
| 2026-12-10 | M3 Form + 下发 gating | 完成 | Form 渲染/校验、secret 保护、full+交互禁止 |
| 2026-12-10 | M4 文档与验收 | 进行中 | 文档/typecheck/test/build 完成；真实 bridge + ACP Agent 手工验收待做 |

### 最近验证

- `npm run typecheck`：通过
- `npm test`：8 个测试文件、46 个测试通过
- `npm run build`：通过
- 新增测试：`test/interactions.test.ts`（9）、`test/web-interaction.test.ts`（7）

---

## 12. 后续可选

- `auth-url`：通过 `get_interaction_url` 获取临时 URL，只在内存展示，不落库
- 全局待处理交互收件箱 / 总览角标
- bridge `require_service_token = true` 的 per-device 凭据方案
- 多管理员并发响应的乐观锁 / 审计展示
