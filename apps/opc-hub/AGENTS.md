# AGENTS.md — OPC Hub 项目规则

> 平台侧应用：实现 Agent Bridge 的绑定 HTTP 端点 + WebSocket 任务通道，并提供浏览器看板。
> 协议权威来源：`../../packages/agent-bridge/site/src/content/docs/zh-cn/protocol/` 与 `../../packages/agent-bridge/site/src/content/docs/zh-cn/api/`。

## 技术栈

- Node.js ≥ 24（使用内置 `node:sqlite`）、TypeScript `strict`、ESM。
- 运行时依赖仅 `ws`；前端为 TypeScript + 原生 DOM，无打包器。
- 构建：`npm run build`（服务端 `tsc` + 前端 `tsc`）。
- 测试：`npm test`（Vitest）。

## 分层与依赖方向

```
src/main.ts → http/ ws/ services/ → store/ → domain + protocol
src/web/（浏览器）只依赖 http API 与 SSE，不导入服务端代码
```

- `protocol/` 是 wire 类型的唯一来源；不要在别处重新定义消息形状。
- `http/routes/binding.ts` 只做请求校验与响应，业务在 `services/binding.ts`。
- `ws/gateway.ts` 负责连接生命周期；消息落库与派生状态在 `services/ingest.ts`。
- `store/` 里只做 SQL 与行映射，不写业务分支。
- `src/web/` 不出现 `innerHTML` 拼接动态数据（统一 `textContent` / DOM API）。

## 协议铁律

1. 绑定端点必须校验 PKCE S256、回环 `redirect_uri`、稳定 `deviceId`
   （`^bd_(?:[0-9a-f]{32}|[0-9a-f]{12})$`），响应 `device_id` 必须等于请求值。
2. `device_token` / `refresh_token` / 授权码 / 设备码**只存 SHA-256**，日志与 API 永不回显明文。
3. WS 首帧必须是 `hello`；`protocolVersion !== 1` 或 URL/hello 的 `deviceId` 不一致时关闭连接。
4. 按 `capabilities` 降级，不按版本号猜；未知上游消息不得使连接崩溃。
5. 终态 `task_status` 粘滞：重复/迟到的 `running` 不得让终态回退。
6. 不伪造 wire 状态：排队用 `phase`，平台自己的失联态只在本地面板标记 `lost`。
7. 断线导致的日志缺口必须显式展示，不得假装日志完整。

## 安全

- 默认 `HOST=127.0.0.1`；对外暴露必须设置 `ADMIN_TOKEN`，并在反向代理层保护 `/bridge/authorize`。
- 不记录 `Authorization`、`?token=`、请求体中的令牌字段。
- 静态文件做路径穿越防护；管理 API 的 `ADMIN_TOKEN` 可来自 Bearer、`?token=` 或 Cookie。
- 除 `protocol/` 中的白名单外，不把平台参数拼成 shell 字符串（本项目不 spawn 外部进程）。

## 文档

- 改动绑定/WS 行为时同步更新 `docs/protocol-coverage.md` 与 `README.md`。
- 不把未实现能力写成已支持；产物分块传输、表单交互等若只读展示，必须标注「只读/未实现」。

## 能力层与项目

- 设备侧能力层在同仓库的 `packages/opc-capabilities`；本应用只负责部署、解析和展示，不复制其安装/扫描逻辑。
- 部署与项目发现都通过普通 `run_task` + 固定 prompt + `OPC_DEPLOY` / `OPC_PROJECT` 哨兵完成。
- 协议没有项目实体；项目是平台侧 `projects` 表，`run_task` 仍然只认 `cwd`。
- 部署是远程代码执行：固定 commit、显式确认、不把 Git token 写进任务 prompt。
- 无可用 Agent 时只显示引导命令，不伪造派发。
