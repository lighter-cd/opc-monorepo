# 提案：通用插件系统

## Why

`agent-bridge` 的定位是最小化、项目无关的标准协议项目。当前 OPC 维护能力已经进入核心：

- `src/adapters/opc-maintenance.ts` 直接实现 OPC 方法、参数和权限映射；
- `src/app/session.ts` 导入 `scopeForOpcMethod`，核心知道 OPC 方法名；
- `src/app/bootstrap.ts` 与 `src/infra/config.ts` 包含 `[maintenance.opc]` 专属配置；
- 文档和规格引用 `opc-maintenance-v1`；
- 每增加一个领域能力，都要继续修改核心协议、配置和权限判断。

这会让核心协议随业务功能频繁变化，违背最小化侵入原则。

正确方向是：

1. 核心只保留一个**稳定、通用、低频变化**的插件协议；
2. 插件自行定义方法、参数、结果、错误和文档；
3. 插件独立打成 npm 包；
4. `agent-bridge` 只负责加载本地配置指定的插件包、转发插件消息、做通用超时/并发/权限/审计；
5. OPC 维护迁出核心，成为第一个插件包。

## What Changes

- **把现有 `plugin` / `plugin_result` 信封固定为插件协议 v1**，不再为每个业务新增核心消息类型；
- 新增通用插件宿主：
  - 从本地配置加载指定 npm 包；
  - 读取包内 `agentBridge` 清单；
  - 启动插件子进程并握手；
  - 转发 `method + params`，返回 `result / error`；
  - 插件崩溃、超时、重启、并发和消息大小由核心统一处理。
- 扩展 `hello.plugins` 描述符，使插件可以声明：
  - `id`、`version`、`protocolVersion`；
  - 方法列表；
  - 每个方法所需 scope（核心据此鉴权）。
- 新增通用配置：

```toml
[plugins.opc]
enabled = true
package = "@opc/agent-bridge-plugin-opc"
protocol_version = 1

[plugins.opc.options]
# 插件自有配置，核心不解释
```

- **OPC 维护迁出核心**：
  - `src/adapters/opc-maintenance.ts`、`[maintenance.opc]`、OPC scope 映射移入插件包；
  - 核心不再导入 OPC 模块；
  - OPC 契约、测试、文档由插件包拥有。
- **直接切换，无兼容期**：
  - 核心改用 `plugin` / `plugin_result` 与 `hello.plugins`；
  - 删除 `extension` / `extension_result` 和 `hello.extensions`；
  - `opc_hub` 同批更新，不保留双栈。
- 新增插件包 `@opc/agent-bridge-plugin-opc`，位于
  `opc-maintenance/packages/agent-bridge-plugin-opc/`。

### 插件批准

插件默认不加载。用户必须：

1. 安装 npm 包到本地插件目录；
2. 在 `~/.agent-bridge/config.toml` 显式配置 `[plugins.<id>]`；
3. 运行 `agent-bridge plugins approve <id> --yes`，阅读包名、版本、入口和权限警告；
4. 批准绑定包版本与入口 sha256；包或入口变化后批准失效。

本提案**不包含**：

- 插件市场、远程安装、自动升级；
- 非 Node 插件的完整支持；
- 修改 `PROTOCOL_VERSION`。

## Impact

### 核心代码

- 新增 `src/plugins/`：宿主、清单、生命周期、协议转发、错误映射；
- `src/protocol.ts`：描述符新增可选 `protocolVersion` / `scopes`，消息类型不新增；
- `src/app/session.ts`：移除 `scopeForOpcMethod`，改为插件描述符查 scope；
- `src/app/bootstrap.ts`：从 `[plugins.*]` 加载插件；
- `src/infra/config.ts`：新增 `[plugins]`，逐步废弃 `[maintenance]`。

### 插件包

- 新 npm 包包含：
  - `agentBridge` 清单；
  - stdio 插件入口；
  - OPC 方法实现/对 `opc-maintenance` 的调用；
  - 自有契约、测试、README。
- 插件包可独立版本化、独立发布、独立回滚。

### 兼容性

- `plugin` 字段保持不变；
- 旧 OPC 行为在迁移期保留；
- `hello.plugins` 旧字段保持，新增字段可选；
- 未启用插件的设备行为不变。

### 安全

- 核心只按插件描述符声明的 scope 鉴权；
- 插件必须本地配置、固定包名/版本，不从平台传入任意包名或 URL；
- 插件子进程不继承不必要的环境变量；
- 插件失败不得导致 bridge 退出；
- 审计记录插件 id、方法、requestId、结果码、耗时。
