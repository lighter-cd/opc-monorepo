## ADDED Requirements

### Requirement: 维护方法由独立执行器实现

`opc` 扩展的 `capabilities.status`、`capabilities.install`、`capabilities.rollback`、`projects.scan`、`projects.forget` SHALL 由维护工具执行，agent-bridge 只负责信封、策略和错误映射。其中 `projects.forget` 的匹配、备份和删除实现也归维护工具，不需要 LLM，也不依赖能力包。

#### Scenario: 平台下发安装

- **WHEN** agent-bridge 收到 `extensionMethod=capabilities.install`
- **THEN** 它以固定参数数组调用维护工具
- **AND** 不拼接 shell
- **AND** 将结构化结果映射为 `extension_result`

#### Scenario: 方法未启用

- **WHEN** 设备未声明对应方法
- **THEN** 请求被拒绝
- **AND** 不尝试回退到编程助手执行

#### Scenario: 删除方法执行

- **WHEN** 平台下发 `projects.forget`
- **THEN** 维护工具使用自身实现完成匹配、备份与删除
- **AND** 不调用编程助手或能力包中的删除命令

### Requirement: 能力包来源必须固定

维护工具 SHALL 只从本地固定目录、本地索引或显式 `--pack` 解析能力包，并校验 ref、commit 和 sha256；不得接受平台传入任意 URL。

#### Scenario: 来源缺失

- **WHEN** 本地 `pack_dir` / `pack_index` 中没有匹配 `ref/commit` 的包
- **THEN** 返回 `pack_not_found`
- **AND** 不下载、不执行未知来源

#### Scenario: 校验失败

- **WHEN** 能力包 sha256 或 commit 与索引不一致
- **THEN** 返回 `verification_failed`
- **AND** 保留现有安装

### Requirement: installed.json 向后兼容

维护工具 SHALL 读取 v1 `installed.json`，写入包含 v1 字段的 v2 超集，并在接管前备份原文件。

#### Scenario: 接管旧安装

- **WHEN** 维护工具首次在已有 `installed.json` 的设备上运行
- **THEN** 它保留 `version`、`release`、`ref`、`commit`、`releaseDir`、`installedAt`、`targets`、`capabilities`、`minNode`
- **AND** 追加 `schemaVersion`、`pack`、`maintainer`、`previous`
- **AND** 旧 MCP `capability_status` 仍能读取

#### Scenario: 旧文件损坏

- **WHEN** `installed.json` 无法解析
- **THEN** 返回明确错误并保留原文件
- **AND** 不覆盖、不删除 releases

### Requirement: 删除操作受平台与本地双重约束

维护工具 SHALL 要求 `projects.forget` 的 `apply` 操作同时满足平台审批、本地 `allow_apply_forget=true`，并默认 dry-run、执行前备份。

#### Scenario: 平台绕过审批

- **WHEN** 未审批的 `projects.forget apply=true` 到达设备
- **THEN** agent-bridge 或维护工具拒绝执行
- **AND** 返回 `permission_denied`

#### Scenario: 审计记录

- **WHEN** 维护方法执行完成
- **THEN** 记录 method、requestId、requestedBy、purpose、ref/commit、结果码和耗时
- **AND** 不记录凭据或会话内容
