# 提案：抽离独立维护工具，opc-capabilities 退化为能力包

## Why

`opc-capabilities` 当前同时承担“能力实现”和“能力生命周期维护”两类职责：

- 能力实现：项目扫描、项目记录清除、`opc-projects` MCP、编程助手 skills；
- 生命周期维护：安装、状态、回滚、卸载、助手配置写入、发布打包、首次引导。

这带来几个问题：

1. **职责耦合**：一个 skill 或扫描逻辑的改动，可能迫使整个安装器一起发布；安装器缺陷也会阻塞能力更新；
2. **权限边界模糊**：安装、写助手配置、删除 session 记录属于高风险操作，却和能力实现共享同一发布物；
3. **agent-bridge 仍依赖本项目安装器**：`opc-maintenance` 适配器目前执行
   `package_dir/dist/cli/opc-cap.js`，本项目事实上仍是维护执行器；
4. **定位不一致**：目标定位已经调整为“编程助手的扩展能力实现”，但代码仍在提供 `opc-cap install/rollback`；
5. **审计与回滚粒度**：维护工具与能力包无法独立版本化、独立审查、独立回滚。

因此需要把安装/删除维护抽离为独立维护工具，让本项目只负责能力实现与能力包。

## What Changes

- **新增独立维护工具 `opc-maintenance`**（仓库或 agent-bridge 内独立 package）：
  - 负责能力包安装、状态、回滚、卸载；
  - 负责 5 个助手的 skill/MCP 配置写入、备份、锁、作用域；
  - 负责 dev/release 保护、manifest/sha256/commit 校验；
  - 负责删除维护的实现与执行（`projects.forget`），默认 dry-run，`apply` 需本地开关；
  - 对外提供固定 CLI 入口 + 参数数组，不执行任意 shell。
- **`opc-capabilities` 退化为能力包**：
  - 保留 `skills/`、`opc-projects` MCP、项目扫描等只读能力实现；
  - 删除安装/状态/回滚/卸载 CLI、助手配置写入、项目记录清除、首次引导与卸载脚本；
  - 能力包不再提供任何破坏性入口；
  - 产出带 `manifest.json`、sha256、targets 的能力包 tarball；
  - `capability_status` 继续以只读方式兼容 `installed.json`。
- **`agent-bridge` 只保留信封与策略**：
  - `opc-maintenance` 适配器改为调用维护工具固定入口；
  - 配置从 `package_dir` 演进为 `maintainer_dir`（保留兼容别名）；
  - 继续负责并发、超时、`allow_apply_forget`、错误映射和审计。
- **`opc_hub` 保持扩展入口**：
  - wire 协议不变，继续发送 `extension`；
  - 下线旧的助手 prompt 维护路径（`capability.deploy/rollback`、`project.discover`）；
  - 保留审批、落库、重试。
- **契约迁移**：
  - `opc-maintenance-v1` 的方法语义、参数、错误码由维护工具拥有；
  - 能力包只保留 manifest schema 与能力入口说明。

### 已确认的关键决策

- **D1：采用方案 B**，新建独立仓库 `opc-maintenance`；
- **D2：`projects.forget` 实现整体迁入维护工具**。它是纯确定性代码（读元数据、匹配、备份、删除），
  不需要 LLM，也不应留在能力包中形成第二个破坏性入口。

本提案**不包含**：

- 多能力包组合市场/依赖解析；
- `extension` / `extension_result` 信封变更；
- 新的平台审批模型；
- 具体代码实施（本提案只定义边界、schema 与任务）。

## Impact

### 代码与仓库

- `opc-capabilities` 删除约 2000–2500 行安装/助手配置/删除逻辑，保留 scan/MCP/skills；
- 新建 `opc-maintenance`（或 agent-bridge `packages/opc-maintenance/`）；
- `agent-bridge` 适配器与配置调整，协议类型不变；
- `opc_hub` 删除旧 prompt 维护入口，保留扩展路径。

### 发布与制品

- 新增维护工具制品：tarball + `SHA256SUMS` + `release.json`；
- 能力包制品继续存在，但不再包含安装器；
- 需要固定“bridge / maintainer / pack”三者版本组合；
- 维护工具需解决引导问题：随 agent-bridge 发布固定副本，或设备预装。

### 兼容性

- `installed.json` 必须兼容现有安装，维护工具原地接管；
- `~/.opc/current`、`releases/`、`bin/` 布局保持不变；
- `manifest.json` 升级到 v2，但维护工具需能读取旧安装状态；
- `agent-bridge` 保留 `package_dir` 兼容别名，避免一次性切换失败。

### 安全

- 高风险维护逻辑集中到独立项目，便于单独审查；
- 删除操作继续受平台审批、`allow_apply_forget`、默认 dry-run、备份四层约束；
- 能力包不再拥有写助手配置的权限；
- 所有路径规范化，拒绝 NUL 和相对路径；
- 维护工具不执行 shell，不接受自由 prompt。

### 运维

- 多一个制品需要构建、签名、固定 sha256；
- 设备升级路径需要灰度与回滚演练；
- Windows/WSL 需要额外验证符号链接、路径和配置写入。
