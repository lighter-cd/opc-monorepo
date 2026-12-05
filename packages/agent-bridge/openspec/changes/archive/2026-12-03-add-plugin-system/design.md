# 设计：通用插件系统

## 1. 当前侵入点

| 位置 | 侵入 |
| --- | --- |
| `src/adapters/opc-maintenance.ts` | OPC 方法、参数、scope、打包路径全在核心 |
| `src/app/session.ts` | `import { scopeForOpcMethod }`，核心知道 OPC 方法 |
| `src/app/bootstrap.ts` | 读取 `[maintenance.opc]` 并创建 OPC 执行器 |
| `src/infra/config.ts` | OPC 专属配置字段 |
| `openspec/specs/opc-maintenance/` | 核心规格包含 OPC 业务 |
| README | 核心文档描述 OPC 方法 |

`plugin` / `plugin_result` 本身是通用信封，可以保留；问题在于核心实现和配置仍然绑定 OPC。

## 2. 设计原则

1. **核心只认识插件，不认识 OPC**；
2. **插件协议 v1 冻结**：只增加可选字段，不再为业务新增核心消息；
3. **插件协议内容不透明**：核心只解析 `id / method / requestId / params / result / error`；
4. **插件独立 npm 包**：版本、依赖、文档、测试、发布均独立；
5. **本地显式加载**：平台不能传任意包名、路径或 URL；
6. **进程隔离**：插件崩溃不得拖垮 bridge；
7. **权限由描述符声明**：核心做方法级最小 scope，插件做更细的本地策略。

## 3. 核心插件协议 v1

继续使用现有消息，不新增核心消息类型。

### 3.1 hello 描述符

```json
{
  "type": "hello",
  "protocolVersion": 1,
  "plugins": [
    {
      "id": "opc",
      "version": 1,
      "protocolVersion": 1,
      "methods": [
        "capabilities.status",
        "capabilities.install",
        "capabilities.rollback",
        "projects.scan",
        "projects.forget"
      ],
      "scopes": {
        "capabilities.status": "device:read",
        "capabilities.install": "device:maintain",
        "capabilities.rollback": "device:maintain",
        "projects.scan": "device:read",
        "projects.forget": "device:read"
      }
    }
  ]
}
```

- `id/version/methods` 保持现有字段；
- `protocolVersion` 表示插件宿主协议版本；
- `scopes` 是方法级最小权限；
- 更细的权限（如 `projects.forget apply` 需要 maintain）由插件在收到 `context.grantedScopes` 后自行判断；
- `params/result` 的 schema 完全由插件定义，核心不校验业务字段。

### 3.2 请求与结果

```json
{
  "type": "plugin",
  "plugin": "opc",
  "pluginVersion": 1,
  "pluginMethod": "projects.scan",
  "requestId": "req_...",
  "params": {},
  "timeoutMs": 300000,
  "requestedBy": "platform",
  "purpose": "project-discovery"
}
```

```json
{
  "type": "plugin_result",
  "plugin": "opc",
  "pluginVersion": 1,
  "pluginMethod": "projects.scan",
  "requestId": "req_...",
  "ok": true,
  "result": {}
}
```

核心只做：

- `plugin` 必须匹配已加载插件；
- `pluginMethod` 必须在该插件 `methods` 中；
- 按 `scopes[method]` 做服务身份鉴权；
- 限制 `requestId`、`params` 大小、`timeoutMs`；
- 转发给插件；
- 校验 `result` 大小；
- 记录审计。

## 4. 插件 npm 包契约

### 4.1 package.json

```json
{
  "name": "@opc/agent-bridge-plugin-opc",
  "version": "0.1.0",
  "main": "dist/plugin.js",
  "agentBridge": {
    "id": "opc",
    "protocolVersion": 1,
    "entry": "dist/plugin.js",
    "minBridgeVersion": "1.0.0"
  }
}
```

- `agentBridge.id` 必须与配置项 key 一致；
- `entry` 由核心用当前 Node 执行；
- `minBridgeVersion` 不满足时拒绝加载；
- 插件包自带依赖，核心不为插件安装依赖。

### 4.2 stdio 生命周期

核心启动插件子进程，使用逐行 JSON：

```text
core → plugin  { "type": "init", "protocolVersion": 1, "bridgeVersion": "1.0.0",
                 "pluginId": "opc", "options": {...} }
plugin → core  { "type": "ready", "id": "opc", "version": "0.1.0",
                 "descriptor": { "methods": [...], "scopes": {...} } }

core → plugin  { "type": "invoke", "requestId": "req_...", "method": "projects.scan",
                 "params": {...}, "timeoutMs": 300000,
                 "context": { "requestedBy": "...", "purpose": "...", "grantedScopes": [...] } }
plugin → core  { "type": "result", "requestId": "req_...", "ok": true, "result": {...} }
plugin → core  { "type": "result", "requestId": "req_...", "ok": false,
                 "error": { "code": "...", "message": "...", "retryable": false } }

core → plugin  { "type": "shutdown" }
```

- stdout 只放协议 JSON；日志走 stderr；
- 单条消息默认上限 1 MiB；
- 并发默认 1，可按插件配置；
- 超时后核心返回 `plugin_timeout`，插件结果晚到则丢弃；
- 崩溃后指数退避重启，连续失败标记不可用；
- 插件未 ready 时不出现在 `hello.plugins`。

## 5. 配置

```toml
[plugins.opc]
enabled = true
package = "@opc/agent-bridge-plugin-opc"
version = "0.1.0"          # 可选，固定版本
protocol_version = 1
plugin_dir = "~/.agent-bridge/plugins"  # 可选，本地包解析根

[plugins.opc.options]
maintainer_dir = "~/.agent-bridge/vendor/opc-maintenance"
pack_dir = "~/.agent-bridge/packs/opc-capabilities"
allow_apply_forget = false
```

- 核心不解释 `options`，原样传给插件；
- 包解析顺序：显式 `plugin_dir` → 用户插件目录 → agent-bridge 自身 `node_modules`；
- 只接受本地已安装 npm 包，不接受平台传入包名/URL；
- `version` 不匹配时拒绝加载；
- 迁移期保留 `[maintenance]` 别名，内部转换为 `[plugins.opc]`。

## 6. 权限

1. 平台连接仍使用 `device:read` / `device:maintain` scope；
2. 核心按 `descriptor.scopes[method]` 检查最小 scope；
3. 插件收到 `context.grantedScopes`，可做更严格判断；
4. 例如 `projects.forget` 的方法级 scope 是 `device:read`（允许 dry-run），
   插件在 `params.apply === true` 时要求 `device:maintain`，并检查本地 `allow_apply_forget`；
5. 核心不再包含任何 OPC 方法名或特殊分支。

## 7. 隔离与审计

- 每个插件一个子进程；
- 不继承无关环境变量，只给必要变量和显式 options；
- 崩溃只影响该插件；
- 核心审计：plugin id、method、requestId、requestedBy、purpose、结果码、耗时；
- 不记录 params 中的敏感字段（由插件声明或核心只记录摘要）。

## 8. OPC 插件迁移

OPC 插件位于 `opc-maintenance/packages/agent-bridge-plugin-opc/`：

- `agentBridge` 清单与 stdio 入口；
- OPC 方法、参数校验、结果解析、scope 与本地开关；
- 调用 `opc-maintain` 固定入口，不拼 shell；
- 自有契约、测试、README 和 npm tarball。

核心删除：

- `src/adapters/opc-maintenance.ts`
- `scopeForOpcMethod`
- `[maintenance]` / `[maintenance.opc]`
- OPC 专属规格、配置和 README 方法细节

## 9. 插件批准

插件默认关闭；`enabled = true` 仍不足以加载。用户必须显式批准：

```bash
agent-bridge plugins list
agent-bridge plugins approve opc --yes
agent-bridge plugins revoke opc
```

批准显示：

- 插件 id、包名、版本；
- 入口绝对路径与入口 sha256；
- “以当前用户权限运行”的风险警告；
- 最小 bridge 版本。

批准写入：

```toml
[plugins.opc]
approved = true
approved_version = "0.1.0"
approved_entry_sha256 = "<64-hex>"
```

启动时核心重新计算入口 sha256；版本或入口变化则跳过并警告，要求重新批准。配置启用但未批准的插件不会加载。

## 10. 备选方案

| 方案 | 结论 |
| --- | --- |
| 继续在核心追加 OPC/业务方法 | 拒绝，长期污染核心 |
| 保留 `extension` 兼容层 | 新项目无需兼容，拒绝 |
| 进程内动态 import 插件 | 崩溃会拖垮 bridge；不作为默认 |
| 插件走 HTTP/WebSocket | 多一个监听面；stdio 足够 |
| 插件市场/自动安装 | 超出最小核心；只做本地配置 + 显式批准 |

## 11. 决策

| 编号 | 决策 | 结论 |
| --- | --- | --- |
| P1 | 协议命名 | `plugin` / `plugin_result` / `hello.plugins` |
| P2 | 插件运行时 | stdio 子进程 |
| P3 | OPC 插件位置 | `opc-maintenance/packages/agent-bridge-plugin-opc` |
| P4 | 权限声明 | 描述符 `scopes` + 插件细粒度检查 |
| P5 | 兼容期 | 无，直接切换 |
| P6 | 非 Node 插件 | 本期不支持 |
