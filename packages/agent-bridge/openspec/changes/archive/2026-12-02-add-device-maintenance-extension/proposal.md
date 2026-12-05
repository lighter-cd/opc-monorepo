# 提案：device-maintenance 通用扩展

## Why

当前平台只能通过 `run_task` 把工作交给 LLM 编程助手。项目扫描、能力安装/回滚、项目记录清除属于设备维护操作，不应该由编程助手执行：

- 安装能力是自修改工具链，prompt injection 可能影响结果；
- 依赖模型、权限模式和助手实现差异；
- 审计粒度是任务日志，不是结构化维护操作；
- 把 OPC/项目语义写进主协议会让 agent-bridge 与具体业务耦合。

需要一个通用的、项目无关的扩展通道，让平台把维护任务交给非 LLM 执行器，同时保持主协议和已有 agent 行为不变。

## What Changes

新增可选的 `device-maintenance` 能力与通用扩展信封：

- `hello` 增加可选 `extensions` 声明，包含 `id / version / methods`；
- `capabilities` 增加 `device-maintenance`；
- 平台 → bridge 增加可选 `extension` 消息；
- bridge → 平台增加可选 `extension_result` 消息；
- 定义请求 id、超时、幂等、错误码、未知扩展/未知方法的降级行为；
- 扩展默认不声明；未启用的 bridge 与旧平台不受影响；
- 协议只定义通用信封，不包含 OPC 方法或项目字段。

本期不实现具体维护执行器，不改变 `run_task`、`scan`、ACP/A2A 主路径。

## Impact

- `src/protocol.ts`：新增可选消息类型与 hello 字段；
- `src/app/session.ts`：后续接入扩展分发；本期可只做类型与校验；
- `contracts/asyncapi-3.0.yaml`、README 两份协议表同步；
- `PROTOCOL_VERSION` 保持 1；
- 旧平台不发送扩展，旧 bridge 不声明扩展，双方自动降级；
- 不新增运行时依赖。
