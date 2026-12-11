# 协议覆盖台账

> 对照 `agent-bridge/site/src/content/docs/zh-cn/protocol/messages.md` 与 `.../api/reference.md`。
> 状态定义：**完整** = 读写并参与看板；**只读** = 落库/展示但不提供操作；**未实现** = 明确不承诺。

## 1. 绑定 HTTP 端点

| 端点 | 状态 | 说明 |
| --- | --- | --- |
| `GET /bridge/authorize` | 完整 | 校验 client_id / S256 / 回环 redirect_uri / state，渲染确认页 |
| `POST /bridge/authorize` | 完整 | 一次性授权码（10 分钟，仅存哈希），302 回 `code` + `state`；拒绝回 `access_denied` |
| `POST /api/bridge/token` | 完整 | PKCE S256、redirectUri 精确匹配、设备幂等重绑；支持 `grant_type=refresh_token` 轮换 |
| `POST /api/bridge/device-code` | 完整 | 返回 `device_code` / `user_code` / `verification_uri` / `interval` / `expires_in` |
| `POST /api/bridge/device-token` | 完整 | pending → `428 authorization_pending`；确认后签发；过期/拒绝有公开顶层 `code` |
| `GET/POST /bridge/device` | 完整 | 用户输入短码确认 |
| `GET /api/health` | 完整 | 无需令牌的存活/就绪探针 |

公开错误码：`invalid_device_id`、`invalid_request`、`invalid_client`、`invalid_grant`、
`access_denied`、`expired_token`、`authorization_pending`、`device_bound_to_other_account`、
`device_identity_ambiguous`（单租户下后者不会出现，保留判定位）。

## 2. WebSocket 通道

| 规则 | 状态 |
| --- | --- |
| `/api/bridge/ws?deviceId=` + Bearer `device_token` | 完整 |
| 令牌无效/撤销先升级再 `4401` 关闭（便于 bridge refresh） | 完整 |
| 首帧 hello 10s 超时；`protocolVersion=1`；URL/hello deviceId 一致 | 完整 |
| 同设备新连接替换旧连接（`4001`） | 完整 |
| WS 协议层 ping / 任意帧更新 lastSeen；45s stale、120s 断开 | 完整 |
| 断线后运行中任务自动 `get_task { afterEventSeq }` 补洞 | 完整 |
| 断线/重连写 `platform_note`，UI 显式展示日志缺口 | 完整 |
| 平台看门狗标记 `lost`（仅本地视图） | 完整 |

## 3. 上行消息（bridge → 平台）

| 消息 | 状态 | 处理 |
| --- | --- | --- |
| `hello` | 完整 | 校验并写设备档案、能力、容量、执行策略 |
| `agent_list` | 完整 | Agent 清单全量替换 |
| `scan_progress` | 完整 | 增量合并 |
| `scan_result` | 完整 | 全量替换 |
| `capacity_update` | 完整 | 当前容量 + 历史采样 |
| `pong` | 完整 | 更新时间戳 |
| `task_status` | 完整 | 终态粘滞、phase/queuePosition/result/diff/feedIncomplete |
| `task_log` | 完整 | 分片落库，实时 SSE，ANSI 在浏览器端剥离 |
| `task_step` | 完整 | 步骤流展示 |
| `task_message` | 完整 | 消息展示 |
| `task_artifact` | 只读 | 元数据事件展示；不读取内容 |
| `task_snapshot` | 完整 | `eventSeq` 去重合并，自动补洞 |
| `message_ack` | 只读 | 时间线事件 |
| `session_ack` | 只读 | 时间线事件 |
| `task_interaction_request` | 完整 | 任务详情展示权限/表单；可实时响应 |
| `task_interaction_result` | 完整 | 更新交互状态、错误与结果摘要 |
| `interaction_url` | 只读 | 事件展示；URL 仅来自 bridge |
| `artifact_content` | 只读 | 事件元数据 |
| `artifact_upload_ready` / `_chunk_ack` / `_result` | 只读 | 事件元数据 |
| `artifact_download_ready` / `_chunk` / `_result` | 只读 | 事件元数据 |
| `artifact_transfer_status` | 只读 | 事件元数据 |
| 未知类型 | 降级 | 每个类型告警一次，连接保持 |

## 4. 下行消息（平台 → bridge）

| 消息 | 状态 | 看板入口 |
| --- | --- | --- |
| `run_task` | 完整 | 设备详情 → 下发任务 |
| `cancel_task` | 完整 | 任务详情 → 取消任务 |
| `get_task` | 完整 | 任务详情 → 补取历史；重连自动补洞 |
| `scan` | 完整 | 设备详情 → 重新扫描 |
| `ping` | 完整 | 设备详情 → Ping |
| `close_session` | 已建模 | 无看板入口（类型已定义） |
| `cancel_turn` | 已建模 | 无看板入口 |
| `send_message` | 已建模 | 无看板入口（多轮 UI 未开放） |
| `task_interaction_response` | 完整 | 任务详情 → 权限/表单交互 |
| `get_artifact` | 未实现 | — |
| `get_interaction_url` | 未实现 | — |
| `artifact_upload_start` / `_chunk` / `_complete` | 未实现 | — |
| `artifact_download_start` / `_chunk_ack` | 未实现 | — |

## 5. 能力协商

平台只把 `hello.capabilities` 当作能力边界：

- 没有 `permission-mode` 时，下发 `permissionMode=full` 会被平台直接拒绝；
- 没有 `task-interaction` 或 `execution.interactionEnabled=false` 时，拒绝 `allowInteractive=true`；
- `permissionMode=full` 与 `allowInteractive=true` 同时出现会被拒绝（当前 bridge 的 full 通道不支持交互）；
- 没有 `session-multi-turn` 时，拒绝 `sessionMode=conversation`；
- 工具 `executionModes` 全部为 `single-turn` 时，拒绝开 conversation；
- 没有 `capacity` 时，容量区域显示“未上报”，不猜默认值；
- 没有 `task-step` / `steps: false` 的工具仍会显示步骤区域，但不期待步骤帧。

## 6. 明确不承诺

- 不做 artifact 分块上传/下载与 CAS；
- 不做 `auth-url` 交互的响应操作（permission / form 已支持）；
- 不做多轮 `send_message` 的看板入口；
- `task_snapshot.partialMessages` 未单独展示；重连后以 `events` 为准（半截文本不会写入平台库）；
- 不提供 `beforeEventSeq` 向前翻页；补洞固定使用 `afterEventSeq`；
- 不持久化 bridge 断线期间的日志（bridge 本身也没有重放缓冲），只显示缺口；
- 不实现多用户登录体系；生产部署需自行在反向代理层保护 `/bridge/authorize` 与 `/bridge/device`。

## 7. 平台侧扩展（非协议）

opc_hub 额外实现了不属于 wire protocol 的能力：

- 能力层部署：通过普通 `run_task` 执行固定部署模板，解析 `OPC_DEPLOY` 哨兵；
- 项目发现：通过普通 `run_task` 执行 `opc-project-scan`，解析 `OPC_PROJECT` 哨兵；
- 项目能力 profile：通过 `plugin` 调用 `projects.profile` 检测项目类型；通过 `capabilities.status` / `capabilities.install` 读取/安装项目级能力；
- 项目表、项目候选、从项目下发任务；
- 这些是平台与设备侧 `opc-capabilities` 的约定，**没有修改 agent-bridge 协议**。

