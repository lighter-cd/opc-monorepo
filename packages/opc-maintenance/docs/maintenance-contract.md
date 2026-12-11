# OPC Maintenance 契约 v1

> 状态：已实现。
> 归属：`opc-maintenance`。`agent-bridge` 的 `opc-maintenance` 适配器引用本契约，不复制命令定义。

## 1. 插件标识

```text
plugin: opc
pluginVersion: 1
```

agent-bridge 通过 `hello.plugins` 声明支持：

```json
{
  "id": "opc",
  "version": 1,
  "methods": [
    "capabilities.status",
    "capabilities.install",
    "capabilities.rollback",
    "projects.scan",
    "projects.forget"
  ]
}
```

未声明的方法不得调用；未知方法返回 `method_not_supported`。

## 2. 方法白名单

| 方法 | 作用 | 最小 scope |
| --- | --- | --- |
| `capabilities.status` | 读取能力层安装状态 | `device:read` |
| `capabilities.install` | 安装/更新能力层 | `device:maintain` |
| `capabilities.rollback` | 回滚到指定 release | `device:maintain` |
| `projects.scan` | 只读扫描项目元数据 | `device:read` |
| `projects.profile` | 只读检测项目类型并推荐能力 profile | `device:read` |
| `projects.forget` | 清除项目/session 记录；默认 dry-run | dry-run: `device:read`；apply: `device:maintain` |

不在白名单中的方法一律拒绝。执行器不得提供任意 shell、任意 CLI 参数或自由 prompt。

## 3. 通用参数

所有方法共享：

```json
{
  "requestId": "req_...",
  "plugin": "opc",
  "pluginVersion": 1,
  "pluginMethod": "capabilities.status",
  "params": {},
  "timeoutMs": 300000
}
```

约束：

- `requestId` 必填、非空、≤128 字符；
- `params` 必须是对象，序列化后 ≤64 KiB；
- `timeoutMs` 默认 300000，允许 5000–1800000；
- 执行器不得把 `params` 拼成 shell 字符串；
- 所有路径参数先规范化；拒绝包含 NUL 的路径。

## 4. 方法定义

### 4.1 `capabilities.status`

参数：

```json
{
  "scope": "auto|global|project",
  "project": "/abs/path"
}
```

- `scope` 默认 `auto`；
- `project` 仅在 project/auto 下使用，默认执行器工作目录；
- 只读。

结果：

```json
{
  "ok": true,
  "scope": "project",
  "projectDir": "/abs/path",
  "opcHome": "/abs/path/.opc",
  "current": "/abs/path/.opc/releases/dev",
  "releases": ["dev"],
  "installed": {}
}
```

### 4.2 `capabilities.install`

参数：

```json
{
  "ref": "v0.2.0",
  "commit": "<40-hex>",
  "scope": "global|project",
  "project": "/abs/path",
  "targets": "cli,opencode",
  "profile": "web-h5-php",
  "capabilities": ["hard-constraints", "lnmp-docker"],
  "locale": "zh-cn",
  "force": false
}
```

约束：

- `ref` 必填；生产不得使用 `latest` / 分支；
- `commit` 必填且为 40 位小写十六进制；
- `scope` 默认按 ref 决定：`dev` → `project`，其它 → `global`；
- `targets` 默认 `auto`，只允许 manifest 中的能力 ID、`cli`、`auto`、`all`、`none`；
- `profile` / `capabilities` 选择项目级 skills；`capabilities` 优先于 profile；
- `locale` 只允许 `zh-cn` / `en`；
- `force` 只用于显式覆盖项目级 dev 安装；
- 不接受 Git token、私钥、环境变量。

结果：

```json
{
  "ok": true,
  "scope": "project",
  "release": "0.1.0",
  "commit": "<40-hex>",
  "releaseDir": "/abs/path/.opc/releases/<commit>",
  "targets": { "cli": true, "assistants": ["opencode"] },
  "warnings": []
}
```

执行器应解析 `OPC_DEPLOY` JSONL，只有 `phase=done, ok=true` 才算成功。

### 4.3 `capabilities.rollback`

参数：

```json
{
  "to": "dev",
  "scope": "auto|global|project",
  "project": "/abs/path"
}
```

结果：

```json
{
  "ok": true,
  "scope": "project",
  "release": "0.1.0",
  "commit": "dev",
  "releaseDir": "/abs/path/.opc/releases/dev",
  "targets": {},
  "warnings": []
}
```

### 4.4 `projects.scan`

参数：

```json
{
  "roots": ["/abs/path"],
  "maxProjects": 500,
  "timeoutMs": 15000
}
```

结果：与 `opc-projects` MCP `scan_projects` 的 `ScanReport` 一致。

约束：

- 只读；
- 不读取 prompt、回复、文件内容、环境变量、令牌、shell history；
- `roots` 必须规范化；不接受相对路径。

### 4.5 `projects.profile`

参数：

```json
{ "project": "/abs/path" }
```

结果：`opc-project-profile detect` 的 JSON，包含 `profile`、`detected`、`recommended`、
`overrides`、`reasons`。

约束：

- 只读；
- 只读取项目结构元数据（composer/package/docker/views 等），不读源码正文；
- 不写配置、不执行项目命令。

### 4.6 `projects.forget`

参数：

```json
{
  "paths": ["/abs/path"],
  "sources": ["all"],
  "apply": false,
  "backupDir": "/tmp/opc-project-forget-..."
}
```

约束：

- 默认 `apply=false`，只 dry-run；
- `apply=true` 需要 `device:maintain`，且执行器本地策略必须允许；
- `paths` 必填、非空、绝对路径；
- `sources` 只允许已实现的 source ID 或 `all`；
- 删除前必须备份；
- 不删除项目源文件，只删除助手记录。

结果：与 `opc-project-forget --json` 报告一致。

## 5. 权限模型

| 操作 | Scope | 本地额外条件 |
| --- | --- | --- |
| status | `device:read` | 插件已启用 |
| scan | `device:read` | 插件已启用 |
| forget dry-run | `device:read` | 插件已启用 |
| install | `device:maintain` | 固定 ref/commit |
| rollback | `device:maintain` | 目标 release 存在 |
| forget apply | `device:maintain` | `allow_apply_forget = true` |

执行器必须同时满足平台 scope 和本地配置；平台授权不能绕过本地开关。

## 6. 错误码

| code | 含义 |
| --- | --- |
| `invalid_request` | 参数形状/类型/大小非法 |
| `unsupported_scope` | scope 不在允许集合 |
| `method_not_supported` | 方法未声明或未启用 |
| `dev_install_exists` | 项目级 dev 安装拒绝被 release 覆盖 |
| `commit_mismatch` | commit 与 manifest/期望不一致 |
| `checksum_mismatch` | tarball/manifest 校验失败 |
| `install_lock` | 已有安装进程 |
| `permission_denied` | scope 或本地策略拒绝 |
| `not_installed` | 尚未安装 |
| `backup_failed` | 删除前备份失败 |
| `timeout` | 执行超时 |
| `aborted` | 被取消 |
| `internal` | 未分类内部错误 |

## 7. 结果返回

执行器返回结构化 result，不要求平台解析 CLI stdout。允许附带：

```json
{
  "lines": ["OPC_DEPLOY ..."],
  "stderr": "..."
}
```

但 `lines`/`stderr` 必须截断，且不得包含凭据。平台应以结构化字段为准。

## 8. 与 CLI 的映射

| 方法 | CLI |
| --- | --- |
| `capabilities.status` | `opc-maintain status --json --scope ... --project ...` |
| `capabilities.install` | `opc-maintain install --pack ... --ref ... --commit ... --scope ... --targets ... --jsonl` |
| `capabilities.rollback` | `opc-maintain rollback --to ... --scope ... --project ... --jsonl` |
| `projects.scan` | `project-scan --format json` |
| `projects.forget` | `project-forget --path ... --source ... --json` |

执行器必须使用固定 Node 入口和参数数组，不经过 shell。

## 9. 版本策略

- `opc-maintenance-v1` 的语义变更（参数/结果/错误/权限）→ 升 `pluginVersion`；
- 新增方法 → 在 `methods` 列表增加，保持 v1；
- 删除/重命名方法 → 升版本；
- 不改变 agent-bridge 的 `PROTOCOL_VERSION`；插件版本独立协商。

## 10. 机器可读目录

[`contracts/opc-maintenance-v1.json`](../contracts/opc-maintenance-v1.json) 提供方法、参数、结果和 scope 的机器可读目录，供 agent-bridge 适配器和测试引用。
