## ADDED Requirements

### Requirement: 维护工具拥有能力包生命周期

系统 SHALL 由独立维护工具负责能力包的安装、状态、回滚和卸载，`opc-capabilities` 不再提供这些职责。

#### Scenario: 安装能力包

- **WHEN** 维护工具收到安装请求
- **THEN** 它校验能力包来源、manifest、commit 和 sha256
- **AND** 写入 `~/.opc` 或 `<project>/.opc`
- **AND** 按 targets 写入助手 skill/MCP 配置
- **AND** 输出 `OPC_DEPLOY` 进度行和最终 JSON 结果

#### Scenario: 能力包项目未启用维护工具

- **WHEN** 设备没有可用的维护工具
- **THEN** 安装/回滚/卸载请求失败并返回明确错误
- **AND** 不调用编程助手执行维护

### Requirement: 固定 CLI 契约

维护工具 SHALL 提供稳定的固定入口，使用参数数组接收输入，不执行 shell，并返回稳定退出码与结构化输出。

#### Scenario: 非法参数

- **WHEN** 参数缺失、类型错误或包含相对路径/NUL
- **THEN** 返回退出码 `2`
- **AND** 输出 `invalid_request` 错误对象

#### Scenario: 维护工具版本握手

- **WHEN** agent-bridge 调用 `opc-maintain --version --json`
- **THEN** 返回版本、支持的契约版本和 manifest schema 版本
- **AND** 握手失败时不声明 `device-maintenance` 扩展

### Requirement: 作用域与 dev 保护

维护工具 SHALL 按 `auto/global/project` 解析作用域，并阻止项目级 release 安装覆盖已有项目级 dev 安装，除非显式 `--force`。

#### Scenario: release 覆盖项目级 dev

- **WHEN** 项目级已有 dev 安装且请求安装 release
- **THEN** 拒绝安装并返回 `dev_install_exists`
- **AND** 现有安装和助手配置保持不变

#### Scenario: 显式 force

- **WHEN** 请求带有 `--force`
- **THEN** 允许覆盖项目级 dev 安装
- **AND** 先备份旧 release 与助手配置

### Requirement: 助手配置写入安全

维护工具 SHALL 在修改任何助手配置前备份，且解析失败时不得覆盖原文件。

#### Scenario: 配置不是合法 JSON/JSONC/TOML

- **WHEN** 维护工具无法解析目标助手配置
- **THEN** 跳过写入并记录 warning/error
- **AND** 原文件字节保持不变

#### Scenario: 安装中断

- **WHEN** 写入过程中发生错误
- **THEN** 旧 release 和旧助手配置仍可使用
- **AND** 维护工具清理临时文件与锁

### Requirement: 删除维护默认 dry-run

维护工具 SHALL 拥有 `projects.forget` 的匹配、备份和删除实现，默认只预览匹配项，只有显式 `apply` 且本地 `allow_apply_forget` 开启时才执行删除；不得依赖能力包提供删除入口。

#### Scenario: 未启用 apply

- **WHEN** 请求 `projects.forget` 且 `apply=true`
- **AND** 本地未启用 `allow_apply_forget`
- **THEN** 返回 `permission_denied`
- **AND** 不删除任何文件

#### Scenario: 执行删除

- **WHEN** 平台审批通过、`apply=true` 且本地开关开启
- **THEN** 维护工具自行匹配目标记录
- **AND** 先备份，再删除匹配的项目/session 记录
- **AND** 返回每个来源的匹配数、删除数和备份目录

#### Scenario: 能力包没有删除入口

- **WHEN** 维护工具执行 `projects.forget`
- **THEN** 它不调用能力包中的任何删除命令
- **AND** 能力包版本变化不影响删除语义和门禁

### Requirement: 维护工具分发固定版本

维护工具 SHALL 以固定版本制品分发，使用 sha256 校验，并允许 agent-bridge 内置固定副本或通过配置覆盖。

#### Scenario: 内置副本缺失

- **WHEN** `maintainer_dir` 指向的固定副本不存在或入口缺失
- **THEN** 维护扩展不启用
- **AND** `hello` 不声明 `device-maintenance`

#### Scenario: 覆盖维护工具版本

- **WHEN** 运维把 `maintainer_dir` 指向另一份已校验制品
- **THEN** agent-bridge 使用该副本
- **AND** 不影响能力包与平台协议版本
