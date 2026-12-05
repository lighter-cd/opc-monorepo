## ADDED Requirements

### Requirement: 能力包只包含扩展能力实现

系统 SHALL 以能力包形式发布 skills、MCP 和只读 CLI，且包内不得包含安装器、卸载器、助手配置写入逻辑、项目记录删除实现或首次引导脚本。

#### Scenario: 构建能力包

- **WHEN** 构建机执行能力包发布命令
- **THEN** 产物包含 `manifest.json`、`skills/`、MCP 入口和项目扫描/清除入口
- **AND** 产物不包含 `src/core/install.ts`、`src/adapters/assistants/`、`scripts/bootstrap.sh` 或 `scripts/uninstall-all.sh`

#### Scenario: 能力包尝试写助手配置

- **WHEN** 能力包中的任何入口被调用
- **THEN** 它只处理自身能力数据
- **AND** 不写任何编程助手的 skill 或 MCP 配置

#### Scenario: 能力包不提供删除入口

- **WHEN** 检查能力包的可执行入口
- **THEN** 不存在 `project-forget` 或等价的项目/session 删除命令
- **AND** 删除只能由维护工具执行

### Requirement: 能力包 manifest v2

系统 SHALL 为每个发布能力包生成 `schemaVersion: 2` 的 `manifest.json`，声明 pack 身份、版本、ref、commit、minNode，以及每个能力的 id、kind、version、入口或路径、sha256 和 targets。

#### Scenario: 发布包缺少 sha256

- **WHEN** 发布包的某个能力条目缺少 `sha256`
- **THEN** 校验失败并拒绝发布
- **AND** `dev` 包允许缺省并输出 warning

#### Scenario: manifest 主版本未知

- **WHEN** 维护工具读取到未知的 `schemaVersion` 主版本
- **THEN** 拒绝安装并返回 `verification_failed`

### Requirement: 能力包来源可验证

系统 SHALL 使用固定 commit、manifest 和 sha256 绑定能力包，且不得从 Git 读取未构建的 `dist/`。

#### Scenario: 能力包与期望 commit 不一致

- **WHEN** manifest 的 commit 与请求的 commit 不一致
- **THEN** 拒绝安装
- **AND** 不修改现有 `current` 或助手配置

#### Scenario: 能力包从 Git tag 直接运行

- **WHEN** 设备尝试直接运行 Git 工作区中的 `dist/`
- **THEN** 该路径不被支持
- **AND** 维护工具只接受包含 `dist/` 的本地目录或 tarball
