# plugin-system 规格

## Purpose

定义 agent-bridge 的通用插件协议、插件包契约、批准机制与进程隔离。核心只认识插件，不认识
OPC 或其他业务领域。

## Requirements

### Requirement: 核心只提供稳定插件协议

`agent-bridge` SHALL 只定义一套稳定的插件信封、生命周期和权限声明，不包含 OPC 或其他领域方法名、参数或业务分支。

#### Scenario: 新业务接入

- **WHEN** 新增一个领域能力
- **THEN** 只新增插件 npm 包和本地配置
- **AND** 不为该能力新增核心消息类型或核心方法名

#### Scenario: 未启用插件

- **WHEN** 配置中没有启用该插件
- **THEN** `hello.plugins` 不声明它
- **AND** 调用返回 `plugin_not_supported`

### Requirement: 插件描述符声明方法与权限

插件 SHALL 通过 `hello.plugins` 描述符声明 `id`、`version`、`protocolVersion`、`methods` 和每个方法的 `scopes`。

#### Scenario: 方法未声明

- **WHEN** 平台调用描述符中没有的方法
- **THEN** 核心返回 `method_not_supported`
- **AND** 不启动插件调用

#### Scenario: scope 不足

- **WHEN** 平台 scope 不满足 `scopes[method]`
- **THEN** 核心返回 `unauthorized` 或 `permission_denied`
- **AND** 不转发给插件

### Requirement: 插件包本地加载

核心 SHALL 只加载本地配置指定的 npm 包，并校验包名、版本、清单 id 与 `protocolVersion`。

#### Scenario: 包名或版本不匹配

- **WHEN** 配置固定了包名/版本但实际解析结果不一致
- **THEN** 核心拒绝加载
- **AND** 不声明插件

#### Scenario: 平台传入包名

- **WHEN** 平台请求中携带包名、路径或 URL
- **THEN** 核心忽略并拒绝
- **AND** 只使用本地配置

### Requirement: 插件进程隔离

插件 SHALL 在独立子进程中运行，核心负责超时、并发、消息大小、崩溃重启和不可用状态。

#### Scenario: 插件崩溃

- **WHEN** 插件进程异常退出
- **THEN** bridge 保持运行
- **AND** 该插件请求返回结构化错误
- **AND** 按退避策略有限重启

#### Scenario: 插件超时

- **WHEN** 插件超过请求 `timeoutMs`
- **THEN** 核心返回 `plugin_timeout`
- **AND** 丢弃迟到的结果

### Requirement: OPC 不再是核心依赖

核心 SHALL NOT 导入 OPC 适配器、OPC 方法名、OPC scope 映射或 OPC 专属配置。

#### Scenario: 核心构建

- **WHEN** 完成 OPC 插件迁移
- **THEN** `src/` 中不存在 OPC 业务实现
- **AND** OPC 行为由插件包提供

#### Scenario: 兼容迁移

- **WHEN** 设备仍使用旧 `[maintenance]` 配置
- **THEN** 一个发布周期内自动转换为插件配置
- **AND** 行为保持一致

### Requirement: 插件必须显式批准

核心 SHALL 要求本地用户显式批准插件后才能加载，并将批准绑定到包版本与入口 sha256。

#### Scenario: 已启用但未批准

- **WHEN** 插件 `enabled = true` 但 `approved` 不是 `true`
- **THEN** 核心不加载该插件
- **AND** 启动日志给出批准命令和风险警告

#### Scenario: 包或入口变化

- **WHEN** 已批准插件的版本或入口 sha256 与批准记录不一致
- **THEN** 核心跳过该插件
- **AND** 要求用户重新执行 `agent-bridge plugins approve <id> --yes`

#### Scenario: 批准前的风险提示

- **WHEN** 用户运行 `agent-bridge plugins approve <id> --yes`
- **THEN** 输出包名、版本、入口路径、入口 sha256 和“以当前用户权限运行”的风险说明
- **AND** 没有 `--yes` 时不写入批准
