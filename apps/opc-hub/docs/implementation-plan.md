# OPC Hub 实施计划

> 本文是 monorepo 中 `apps/opc-hub` 的落地计划与验收基线。
> 协议来源：`../../packages/agent-bridge/site/src/content/docs/zh-cn/protocol/`、`.../api/`。

## 1. 目标

做一个**平台侧**应用：

1. 实现 Agent Bridge 要求的四个 HTTP 绑定端点；
2. 实现 `/api/bridge/ws` 任务通道（鉴权、hello、心跳、离线判定、上下行消息）；
3. 用浏览器查看所有已联入 bridge 的工作状况（在线状态、容量、Agent 清单、任务、日志、步骤、交互）；
4. 支持从看板下发 / 取消任务与重新扫描设备。

## 2. 技术选型

| 项 | 选择 |
| --- | --- |
| 运行时 | Node.js ≥ 24（内置 `node:sqlite`） |
| 语言 | TypeScript `strict` + `noUncheckedIndexedAccess`，ESM |
| HTTP / WS | `node:http` + `ws` |
| 存储 | SQLite（WAL），零原生编译依赖 |
| 前端 | TypeScript + 原生 DOM，`tsc` 编译到 `public/assets` |
| 测试 | Vitest（单元 + 模拟 bridge 的集成测试） |
| 默认地址 | `127.0.0.1:8788` |

## 3. 目录

```
src/
  main.ts                 装配
  config.ts               环境变量
  protocol/types.ts       wire 类型
  protocol/guards.ts      运行期校验
  store/database.ts       SQLite schema + 查询
  services/binding.ts     PKCE / 授权码 / 设备码 / 令牌
  services/devices.ts     hello / agent_list / 容量 / 在线态
  services/tasks.ts       下发 / 取消 / 重扫 / get_task / 看门狗
  services/ingest.ts      上行消息路由
  services/hub.ts         SSE 事件总线
  http/                   路由、静态文件、响应工具
  ws/gateway.ts           WebSocket 生命周期
  web/                    浏览器端 TypeScript
public/                   index.html / styles.css / 编译产物
docs/                     计划、协议覆盖台账
test/                     单元与集成测试
```

## 4. 绑定端点

| 方法 | 路径 | 要点 |
| --- | --- | --- |
| GET | `/bridge/authorize` | 校验 client_id / PKCE / state / 回环 redirect_uri，渲染确认页 |
| POST | `/bridge/authorize` | 生成一次性授权码，302 回 `redirect_uri?code=&state=` |
| POST | `/api/bridge/token` | 校验 PKCE + code + redirectUri，签发令牌；支持 refresh_token 轮换 |
| POST | `/api/bridge/device-code` | 返回 `device_code` / `user_code` / `verification_uri` / `interval` / `expires_in` |
| POST | `/api/bridge/device-token` | 未确认 428 `authorization_pending`；确认后签发令牌 |
| GET/POST | `/bridge/device` | 用户输入短码确认设备 |

令牌响应固定为：

```json
{ "device_token": "abt_…", "device_id": "bd_…", "refresh_token": "abr_…" }
```

数据库只保存 SHA-256；同一 `deviceId` 重绑时撤销旧令牌并签发新令牌。单租户 `local-admin`；
若未来引入多用户，`owner` 不同时返回 `409 device_bound_to_other_account`。

## 5. WebSocket 通道

- 路径 `/api/bridge/ws?deviceId=…`；Bearer `device_token`。
- 令牌无效/撤销时先升级再以 `4401` / `4403` 关闭，让 bridge 能走 refresh token。
- 首帧 `hello` 10s 超时；`protocolVersion` 必须为 1，`hello.deviceId` 必须等于 URL query。
- 同一设备新连接替换旧连接（旧连接 `4001 replaced`）。
- 心跳：监听 WS 协议层 ping 与任意消息更新 `lastSeenAt`；45s → `stale`，120s → 离线断开。
- 重连后对运行中任务发 `get_task { afterEventSeq }` 补洞；按 `eventSeq` 去重。
- 断线/重连写 `platform_note` 事件，提醒日志缺口。
- 看门狗：设备离线且任务长时间无事件 → `lost=1`（仅平台视图，不改 wire 状态）。

## 6. 上行消息处理

- `hello` / `agent_list` / `scan_progress` / `scan_result`：设备档案与 Agent 清单。
- `capacity_update`：容量 + 采样。
- `task_status`：任务 upsert，终态粘滞，记录 result/diff/feedIncomplete 等。
- `task_log` / `task_step` / `task_message` / `task_artifact`：按事件落库，`eventSeq` 去重。
- `task_snapshot`：按 `eventSeq` 合并补洞。
- `task_interaction_request` / `task_interaction_result`：展示；响应动作标记为后续能力。
- `message_ack` / `session_ack` / `artifact_*`：事件时间线或元数据，明确覆盖级别。
- 未知类型只告警，不断连接。

## 7. 看板 API

```
GET  /api/health
GET  /api/overview
GET  /api/devices
GET  /api/devices/:id
POST /api/devices/:id/scan
POST /api/devices/:id/ping
GET  /api/tasks
POST /api/tasks
GET  /api/tasks/:id
GET  /api/tasks/:id/events
POST /api/tasks/:id/cancel
POST /api/tasks/:id/sync
GET  /api/events        SSE
GET  /metrics           Prometheus 文本
```

## 8. 看板界面

- 顶栏：在线/总设备、运行/排队任务、SSE 状态。
- 设备侧栏 + 卡片：在线/握手/离线、最后心跳、容量、排队、可用 Agent、能力 chips。
- 设备详情：hello 元信息、execution 策略、Agent 表、容量走势、连接历史、近期任务、扫描/Ping。
- 任务详情：状态与 phase、步骤时间线、实时 stdout/stderr、结果、diff、交互、日志缺口提示。
- 操作：下发任务（agent/cwd/prompt/args/timeout/captureDiff/sessionMode/permissionMode）、取消、补取历史。

## 9. 安全

- 默认绑回环；`ADMIN_TOKEN` 保护看板与 `/api/*`；SSE 支持 `?token=`（请求日志需脱敏）。
- 回环 redirect_uri 白名单；授权码/设备码一次性、短 TTL、哈希存储。
- JSON body ≤256KB；静态文件防路径穿越；CSP 仅允许同源资源。
- 不记录/回显令牌与 Authorization。

## 10. 验收

1. `npm run typecheck`、`npm test`、`npm run build` 全绿。
2. 模拟 bridge 集成测试覆盖：PKCE 换 token、WS hello、capacity/task 事件、下发/取消、断线离线、4201 refresh、get_task 补洞。
3. 真实 `agent-bridge connect http://127.0.0.1:8788` 能出现在看板并完成一次任务（`npm run smoke:bridge`，可选）。
4. 文档明确标出「完整 / 降级 / 未实现」能力。
