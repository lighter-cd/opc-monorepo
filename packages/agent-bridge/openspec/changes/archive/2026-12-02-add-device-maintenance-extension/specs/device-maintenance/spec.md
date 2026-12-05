## ADDED Requirements

### Requirement: 设备维护扩展协商

bridge SHALL 只在本地显式启用维护执行器时，在 `hello.capabilities` 中声明
`device-maintenance`，并在可选 `hello.extensions` 中列出扩展 id、版本和已启用方法。
未启用的 bridge SHALL NOT 声明该能力或扩展。

#### Scenario: 维护扩展关闭

- **WHEN** 本地配置未启用维护执行器
- **THEN** `hello` 不包含 `device-maintenance` 和对应 `extensions` 条目
- **AND** 平台不会向该设备发送扩展请求

#### Scenario: 维护扩展启用

- **WHEN** 本地配置启用 OPC 维护执行器
- **THEN** `hello.capabilities` 包含 `device-maintenance`
- **AND** `hello.extensions` 包含 `{ id: "opc", version: 1, methods: [...] }`
- **AND** 只列出实际启用的方法

### Requirement: 通用扩展信封

bridge SHALL 接受 `type = "extension"` 的可选平台消息，并返回
`type = "extension_result"`。扩展消息 SHALL NOT 复用 `run_task` 的
`agentType`、会话、步骤流或权限模式语义。

#### Scenario: 合法扩展请求

- **WHEN** 平台发送包含 `extension`、`extensionVersion`、`extensionMethod`、`requestId` 的扩展请求
- **THEN** bridge 将请求交给对应扩展分发器
- **AND** 返回同一 `requestId` 的 `extension_result`

#### Scenario: 重复 requestId

- **WHEN** 同一连接在 TTL 内重复发送相同 `requestId`
- **THEN** bridge 返回已有结果，不重复执行副作用

### Requirement: 未知扩展与错误隔离

bridge SHALL 对未声明扩展、未声明方法和非法参数返回结构化错误，
SHALL NOT 断开主连接，SHALL NOT 尝试执行未知命令。

#### Scenario: 未知方法

- **WHEN** 平台调用未在 `hello.extensions[].methods` 中声明的方法
- **THEN** bridge 返回 `method_not_supported`
- **AND** 主连接保持可用

#### Scenario: 超限参数

- **WHEN** 扩展参数超过大小限制
- **THEN** bridge 返回 `invalid_params` 或 `too_large`
- **AND** 不启动任何子进程
