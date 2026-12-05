# 设计：能力包与独立维护工具

## 1. 现状与目标

### 1.1 现状证据

`agent-bridge` 当前按固定路径执行本项目的 CLI：

```text
package_dir/dist/cli/opc-cap.js          → capabilities.status / install / rollback
package_dir/dist/cli/project-scan.js     → projects.scan
package_dir/dist/cli/project-forget.js   → projects.forget
```

`opc-capabilities` 当前仍包含：

```text
src/core/install.ts              安装/回滚/dev 保护/锁
src/core/status.ts               安装状态
src/adapters/assistants/         5 个助手配置写入
src/cli/opc-cap.ts               安装 CLI
scripts/bootstrap.sh             首次引导
scripts/uninstall-all.sh         卸载
```

因此，“维护职责已转移”目前只是目标，不是代码事实。

### 1.2 目标边界

```text
opc_hub ──extension──▶ agent-bridge ──固定入口/argv──▶ opc-maintenance
                                                          │
                                                          ├─ 安装/状态/回滚/卸载能力包
                                                          ├─ 写助手 skill/MCP 配置
                                                          ├─ 管理备份/锁/作用域
                                                          ├─ 自行实现项目记录删除
                                                          └─ 调用能力包实现 scan
                                                                  │
                                                                  └─ opc-capabilities（能力包，只读）
```

| 项目 | 拥有 | 不拥有 |
| --- | --- | --- |
| `opc-capabilities` | 只读能力实现、能力包 manifest、scan/MCP/skills | 安装、卸载、助手配置写入、删除实现与策略 |
| `opc-maintenance` | 生命周期、配置适配、备份、校验、删除实现、维护契约 | 只读能力实现、平台审批、传输 |
| `agent-bridge` | 信封、并发/超时/本地开关、调用与错误映射 | 安装逻辑、助手配置格式 |
| `opc_hub` | 提交、审批、审计、重试 | 助手 prompt、设备维护实现 |

## 2. 方案选择

| 方案 | 说明 | 优点 | 缺点 |
| --- | --- | --- | --- |
| A | 全部搬进 agent-bridge | 少一个制品；复用原子写/TOML/跨平台 | 高风险维护逻辑进入公开协议项目；发布耦合；审查面扩大 |
| B | 新建 `opc-maintenance` 仓库 | 独立审查/版本/回滚；职责最清晰 | 多一个仓库和制品；需解决引导 |
| B′ | agent-bridge 内 `packages/opc-maintenance/` | 保留包边界；不加远端仓库 | 发布仍与 bridge 同仓；私有包分发需处理 |
| C | 维持现状，只改文档 | 成本最低 | 与目标定位矛盾，不能作为目标态 |

**建议：方案 B。** 如果团队暂时不接受新仓库，选 B′，但保持独立包、独立 CLI、独立测试。
方案 C 只允许作为迁移过渡。

## 3. 能力包 manifest schema v2（草案）

### 3.1 示例

```json
{
  "schemaVersion": 2,
  "pack": {
    "id": "opc-capabilities",
    "version": "0.2.0",
    "ref": "v0.2.0",
    "commit": "0123456789abcdef0123456789abcdef01234567",
    "minNode": "24",
    "builtAt": "2026-12-02T00:00:00.000Z"
  },
  "capabilities": [
    {
      "id": "project-scan",
      "kind": "cli",
      "version": "0.2.0",
      "entry": "dist/cli/project-scan.js",
      "sha256": "<file-sha256>",
      "targets": ["cli"]
    },
    {
      "id": "opc-projects",
      "kind": "mcp",
      "version": "0.2.0",
      "entry": "dist/mcp/server.js",
      "sha256": "<file-sha256>",
      "targets": [
        "claude-code",
        "codex",
        "opencode",
        "deepseek-harness",
        "codebuddy"
      ],
      "tools": ["scan_projects", "capability_status"]
    },
    {
      "id": "project-discovery",
      "kind": "skill",
      "version": "0.2.0",
      "path": "skills/project-discovery",
      "sha256": "<dir-sha256>",
      "targets": [
        "claude-code",
        "codex",
        "opencode",
        "deepseek-harness",
        "codebuddy"
      ]
    },
    {
      "id": "opc-capabilities",
      "kind": "skill",
      "version": "0.2.0",
      "path": "skills/opc-capabilities",
      "sha256": "<dir-sha256>",
      "targets": [
        "claude-code",
        "codex",
        "opencode",
        "deepseek-harness",
        "codebuddy"
      ]
    }
  ]
}
```

### 3.2 字段规则

- `schemaVersion`：固定 `2`；维护工具必须拒绝未知主版本；
- `pack.id`：全局唯一，能力包身份；
- `pack.version`：semver；
- `pack.ref`：发布 tag 或 `dev`；
- `pack.commit`：40 位小写十六进制，`dev` 例外；
- `pack.minNode`：Node 主版本；
- `capabilities[].id`：包内唯一；
- `capabilities[].kind`：仅允许 `cli` / `mcp` / `skill`；
- `capabilities[].entry` 与 `path` 二选一：`cli`/`mcp` 用文件入口，`skill` 用目录；
- `capabilities[].sha256`：发布包必填；`dev` 包可缺省并产生 warning；
- `capabilities[].targets`：允许安装的助手 ID；`cli` 固定 `["cli"]`；
- 包内**不得**包含：安装器、卸载器、助手配置写入、删除实现、`bootstrap.sh`、`uninstall-all.sh`；
- 能力包只读；任何会修改设备或助手数据的操作必须由维护工具执行。

### 3.3 skill 目录 sha256

目录哈希必须稳定、跨平台：

```text
1. 递归收集目录下所有普通文件（不跟随指向目录外的符号链接）；
2. 相对路径统一使用 "/"，按字典序排序；
3. 对每个文件计算 sha256；
4. 拼接 "relative/path\0<file-sha256>\n"；
5. 对拼接结果再计算 sha256。
```

空目录不参与；符号链接按目标内容处理，但目标必须在目录内，否则拒绝打包。

## 4. installed.json schema v2（兼容草案）

维护工具接管后写入 **v1 超集**，保证旧 MCP 仍可读取：

```json
{
  "version": "0.2.0",
  "release": "0.2.0",
  "ref": "v0.2.0",
  "commit": "0123456789abcdef0123456789abcdef01234567",
  "releaseDir": "/home/user/.opc/releases/0.2.0",
  "installedAt": "2026-12-02T00:00:00.000Z",
  "scope": "global",
  "targets": {
    "cli": true,
    "assistants": {
      "opencode": {
        "skill": { "ok": true, "path": "/home/user/.config/opencode/skills/project-discovery", "mode": "symlink" },
        "mcp": { "ok": true, "path": "/home/user/.config/opencode/opencode.json" }
      }
    }
  },
  "capabilities": [
    "dist/cli/project-scan.js",
    "dist/mcp/server.js",
    "skills/project-discovery",
    "skills/opc-capabilities"
  ],
  "minNode": "24",

  "schemaVersion": 2,
  "pack": {
    "id": "opc-capabilities",
    "version": "0.2.0",
    "sha256": "<tarball-sha256>",
    "ref": "v0.2.0",
    "commit": "0123456789abcdef0123456789abcdef01234567"
  },
  "maintainer": {
    "id": "opc-maintenance",
    "version": "0.1.0",
    "commit": "89abcdef0123456789abcdef0123456789abcdef"
  },
  "previous": {
    "releaseDir": "/home/user/.opc/releases/0.1.0",
    "ref": "v0.1.0",
    "commit": "<40-hex>"
  }
}
```

兼容规则：

- 前 9 个字段保持 v1 名称与语义不变；
- 新 reader 必须接受没有 `schemaVersion` 的旧文件；
- 新 writer 写入 v2 超集；
- 首次接管前备份为 `installed.json.bak.<timestamp>`；
- `current` / `releases/` / `bin/` 布局不变。

## 5. 维护工具 CLI 契约（草案）

### 5.1 命令

```text
opc-maintain install --pack <dir|tarball> --ref <ref> --commit <40hex>
                     [--scope auto|global|project] [--project <dir>]
                     [--targets auto|all|none|cli,<assistant>...]
                     [--force] [--opc-home <dir>] [--json|--jsonl]

opc-maintain status [--scope auto|global|project] [--project <dir>]
                    [--opc-home <dir>] [--json]

opc-maintain rollback --to <release> [--scope auto|global|project]
                      [--project <dir>] [--opc-home <dir>] [--jsonl]

opc-maintain uninstall [--scope project|global|all] [--project <dir>]
                       [--json]

opc-maintain scan [--roots <dir[,dir]>] [--max-projects <n>]
                  [--timeout-ms <n>] [--json]

opc-maintain forget --path <dir> [--path <dir>...]
                    [--source all|<ids>] [--apply]
                    [--backup-dir <dir>] [--json|--jsonl]
```

`forget` 的实现、匹配、备份与删除都在维护工具内，不代理到能力包；`scan` 仍调用能力包。

### 5.2 输出

最终结果统一为 JSON：

```json
{
  "ok": true,
  "command": "install",
  "result": {},
  "warnings": []
}
```

```json
{
  "ok": false,
  "command": "install",
  "error": {
    "code": "dev_install_exists",
    "message": "项目级已存在 dev 安装，使用 --force 覆盖",
    "retryable": false
  }
}
```

安装/回滚的进度继续使用 `OPC_DEPLOY` JSONL（stderr 给人看）：

```text
OPC_DEPLOY {"phase":"start","scope":"project","ref":"dev"}
OPC_DEPLOY {"phase":"install","targets":{...}}
OPC_DEPLOY {"phase":"done","ok":true,"release":"0.2.0"}
```

### 5.3 退出码

| 退出码 | 含义 |
| --- | --- |
| `0` | 成功 |
| `1` | 内部错误 |
| `2` | 参数非法 |
| `3` | 前置条件失败（锁、dev 保护、状态不符） |
| `4` | 校验失败（sha256 / commit / manifest） |
| `5` | 不支持的平台、助手或能力 |
| `6` | 权限不足（包括 apply 未启用） |
| `7` | 资源不存在（release、pack、备份） |

退出码稳定，agent-bridge 只做映射，不解析人类文案。

### 5.4 作用域与 dev 保护

- `auto`：`ref=dev` → project，其它 → global；
- project 只写 `<project>/.opc` 和明确支持的项目级助手配置；
- global 只写 `~/.opc` 和用户级助手配置；
- 项目级已有 dev 安装时，release 安装必须显式 `--force`；
- 修改助手配置前备份，解析失败不覆盖原文件；
- 安装/回滚持锁，失败保留旧 release。

## 6. 能力包来源解析

v1 契约的 `capabilities.install` 只有 `ref` / `commit`，没有能力包地址。维护工具按本地固定来源解析：

```toml
[maintenance.opc]
maintainer_dir = "~/.agent-bridge/vendor/opc-maintenance"
pack_dir = "~/.agent-bridge/packs/opc-capabilities"
pack_index = "~/.agent-bridge/packs/index.json"
allow_apply_forget = false
```

解析顺序：

1. CLI `--pack` 显式路径（运维/测试，不接受平台传入）；
2. `pack_dir` 的 manifest 与 `ref/commit` 匹配；
3. `pack_index` 中匹配 `ref/commit` 的条目，校验 sha256 后使用；
4. 停止并返回 `pack_not_found`。

安全约束：

- 平台不能传任意 URL；
- 默认不联网；
- 未来远程来源必须使用 HTTPS + 本地允许的 base URL + 固定 sha256；
- `pack_index` 条目必须包含 `tarball`、`sha256`、`ref`、`commit`。

契约 v2 可选扩展（本提案不强制）：

```json
{
  "source": { "kind": "index", "id": "opc-capabilities", "ref": "v0.2.0" },
  "sha256": "<tarball-sha256>"
}
```

## 7. agent-bridge 映射

| extension 方法 | 维护工具命令 |
| --- | --- |
| `capabilities.status` | `opc-maintain status --json ...` |
| `capabilities.install` | `opc-maintain install --pack <resolved> --ref ... --commit ... --jsonl` |
| `capabilities.rollback` | `opc-maintain rollback --to ... --jsonl` |
| `projects.scan` | `opc-maintain scan --json ...` |
| `projects.forget` | `opc-maintain forget ... --json` |

配置：

```toml
[maintenance]
enabled = true
max_concurrent = 1
timeout_ms = 300000
allow_apply_forget = false

[maintenance.opc]
maintainer_dir = "~/.agent-bridge/vendor/opc-maintenance"
pack_dir = "~/.agent-bridge/packs/opc-capabilities"
pack_index = "~/.agent-bridge/packs/index.json"
node = "node"

# 过渡期兼容，指向旧 opc-capabilities 安装
# package_dir = "~/.opc"
```

启动握手：

```text
opc-maintain --version --json
→ { "ok": true, "version": "0.1.0", "contractVersions": [1], "packSchemaVersions": [2] }
```

- 入口不存在或握手失败 → 不声明 `device-maintenance` / `extensions`；
- `hello.extensions` 的 `id/version/methods` 不变；
- 维护工具错误码映射到 extension 稳定错误码；
- 过渡期允许 `package_dir` 指向旧安装，调用旧 `opc-cap`；不得同时调用新旧两套。

## 8. opc_hub 切换

- wire 协议不变，继续 `extension` / `extension_result`；
- 维护记录、审批、拒绝、重试保持现状；
- 下线旧路径：
  - `POST /api/devices/:id/capabilities/deploy`
  - `POST /api/devices/:id/capabilities/rollback`
  - `POST /api/devices/:id/projects/discover`
  - 对应的助手 prompt 生成逻辑与 UI 按钮；
- 设备未声明扩展时，返回明确错误，不再静默走 LLM 维护；
- 灰度期可保留旧接口但标记 deprecated，不同时执行。

## 9. 分发与引导

维护工具不能由能力包安装，否则循环依赖。建议：

1. agent-bridge 发布时内置固定维护工具副本：
   ```text
   agent-bridge/assets/opc-maintenance/<version>/
     SHA256SUMS
     release.json
     dist/
   ```
2. `maintainer_dir` 默认指向内置副本；
3. 允许配置覆盖，用于独立升级/回滚；
4. 不发布到公共 npm 时，使用私有 tarball + 固定 sha256；
5. 设备不执行 `npm install`，不从 Git 读取 `dist/`。

能力包继续由本项目构建：

```text
opc-capabilities-pack-<version>.tar.gz
SHA256SUMS
release.json
```

## 10. 升级与回滚

### 10.1 旧安装接管

1. 备份 `installed.json`；
2. 校验 `releaseDir`、`current` 和入口存在；
3. 写入 v2 超集，保留 v1 字段；
4. `status` 必须能报告旧安装；
5. 首次 `install` 前不得删除旧 release。

### 10.2 回滚

- `rollback --to <release>` 切换 `current`，保留 `previous`；
- 助手配置写回失败时保留原配置并报错；
- 维护工具自身回滚通过 `maintainer_dir` 切换固定副本；
- 发布组合清单固定：
  ```json
  {
    "bridge": "1.0.0",
    "maintainer": "0.1.0",
    "pack": "0.2.0"
  }
  ```

## 11. 安全模型

- 固定可执行文件 + argv 数组，禁止 shell；
- 平台不能传任意 URL、任意路径、任意 CLI 参数；
- 路径规范化，拒绝 NUL、相对路径、目录逃逸；
- 符号链接不得指向能力包目录外；
- 助手配置解析失败不覆盖，先备份；
- 删除默认 dry-run；`apply` 需平台审批 + `allow_apply_forget` + 备份；
- 维护工具审计：命令、作用域、ref/commit、requestId、结果码、耗时；不记录凭据；
- 能力包只读，不写助手配置。

## 12. 风险

| 风险 | 影响 | 缓解 |
| --- | --- | --- |
| 引导循环 | 维护工具无法安装自己 | 随 bridge 内置固定副本 / 设备预装 |
| 旧安装损坏 | 设备能力层失效 | 原地接管 + 备份 + 回滚演练 |
| 版本错配 | 安装/扫描失败 | bridge / maintainer / pack 组合清单 |
| 能力包来源不可信 | 任意代码执行 | 本地固定目录/索引 + sha256 + commit |
| 删除绕过审批 | 数据丢失 | 平台审批 + 本地开关 + dry-run + 备份 |
| Windows 配置写入差异 | 安装失败 | 现有 copy fallback + 跨平台测试 |
| 扫描与删除重复助手路径知识 | 维护成本 | 先允许少量重复；重复明显时抽只读元数据模块 |
| 契约漂移 | 平台/设备不兼容 | schema + 两端一致性测试 |

## 13. 评审决策记录

| 编号 | 决策 | 结论 |
| --- | --- | --- |
| D1 | 仓库形态 | **已定：方案 B，新建独立仓库 `opc-maintenance`** |
| D2 | `projects.forget` 实现归属 | **已定：整体迁入维护工具**；纯确定性代码，不需要 LLM；能力包不保留删除入口 |
| D3 | 能力包来源 | 建议：本地 `pack_dir` / 本地索引；远程后续再加 |
| D4 | 契约是否升 v2 | 建议：先保持 v1，来源由本地配置解析；需要平台传源时再升 v2 |
| D5 | 维护工具分发 | 建议：随 agent-bridge 内置固定副本 + `maintainer_dir` 覆盖 |
| D6 | `capability_status` | 建议：保留，读 v2 兼容 `installed.json` |

### D2 说明：为什么整体迁入维护工具

`projects.forget` 不需要 LLM，也不依赖编程助手执行。它只做：

1. 读取各助手的项目/session 元数据；
2. 规范化并匹配目标路径；
3. 备份；
4. 删除匹配记录或文件。

把它留在能力包会出现三个问题：

- 能力包保留破坏性 CLI，违背“能力包只读”的最小权限边界；
- 维护工具仍需依赖能力包版本才能删除，版本耦合仍在；
- 存在绕过维护工具直接执行删除的入口。

因此删除实现、审批门禁、备份和审计全部集中到维护工具。扫描继续保留在能力包；
如果后续扫描与删除的助手路径知识重复明显，再抽共享的只读元数据模块，但不把删除代码放回能力包。
