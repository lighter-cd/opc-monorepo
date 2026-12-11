# OPC Maintenance

OPC 设备维护执行器：安装、状态、回滚、卸载能力包，写入编程助手配置，执行项目记录删除。

> 本项目不实现具体扩展能力。能力实现与能力包由
> [`opc-capabilities`](https://gitee.com/lighter_cd_admin/opc-capabilities) 提供。

维护方法契约见 [`docs/maintenance-contract.md`](docs/maintenance-contract.md)。

## 边界

- 只负责能力包生命周期与删除维护；
- 固定 CLI 入口、参数数组、不执行任意 shell；
- 能力包来源必须固定 ref / commit / sha256；
- 修改助手配置前备份，解析失败不覆盖；
- 删除默认 dry-run，`apply` 需要本地开关。

## 命令

```bash
opc-maintain install (--pack <dir|tarball> [--pack <dir|tarball>...] | --pack-index <file>) --ref <ref> --commit <40hex> \
  [--scope auto|global|project] [--project <dir>] \
  [--profile <id>] [--locale zh-cn|en] \
  [--targets auto|all|none|cli,<assistant>] [--force] \
  [--pack-cache <dir>] [--json|--jsonl]

opc-maintain status [--json] [--scope ...] [--project <dir>]
opc-maintain rollback --to <release> [--scope ...] [--project <dir>] [--json|--jsonl]
opc-maintain uninstall --scope project|global|all [--project <dir>] [--json]
opc-maintain scan --pack <dir|tarball> [--roots <dir[,dir]>] [--json]
opc-maintain profile --project <dir> [--pack <dir|tarball>] [--json]
opc-maintain forget --path <dir> [--path <dir>...] [--apply] [--json]
```

`projects.forget --apply` 需要本地显式开启：

```bash
OPC_ALLOW_APPLY_FORGET=1 opc-maintain forget --path <dir> --apply --json
```

`scan` 代理到能力包的 `dist/cli/project-scan.js`；`profile` 代理到
`dist/cli/project-profile.js`；`forget` 由本项目自行实现。

`--profile` 按能力包 manifest 的 `profiles` 选择 skills；`--capabilities` 可传入
`opc-project-profile` 检测出的精确能力列表（优先于 profile）；`--locale` 选择 skill 的
`zh-cn` / `en` 目录。未指定时安装全部能力并使用默认（中文）目录。

项目级安装首批支持 opencode、CodeBuddy、Claude Code、Codex；DeepSeek Harness 仍后置。
Codex 项目级 skills 写入 `.agents/skills`，MCP 写入 `.codex/config.toml`（仅 trusted project）。

## 多能力包组合

`--pack` 可以重复，维护工具会把多个能力包组合到同一个 release：

```bash
opc-maintain install \
  --pack ./pack-a \
  --pack ./pack-b \
  --ref dev --scope project --project /path/to/project \
  --targets cli,opencode --jsonl
```

组合布局：

```text
releases/<release>/
  manifest.json          # 顶层组合 manifest
  packs/
    pack-a/
    pack-b/
```

规则：

- 每个能力包必须是 `schemaVersion: 2`，且 `pack.id` 唯一；
- capability `id` 全局唯一，冲突直接拒绝；
- 顶层 capability 路径加 `packs/<id>/` 前缀；
- `installed.json` 同时记录 `pack`（组合身份）和 `packs`（成员列表）；
- 单个 `--pack` 仍保持原有根目录布局。

## 能力包索引

`--pack-index` 指向本地索引，按 `ref` / `commit` 选择 tarball，并在解压前校验 sha256：

```json
{
  "schemaVersion": 1,
  "packs": [
    {
      "id": "opc-capabilities",
      "ref": "v0.2.0",
      "commit": "0123456789abcdef0123456789abcdef01234567",
      "tarball": "opc-capabilities-pack-0.2.0.tar.gz",
      "sha256": "<64 位小写十六进制>"
    }
  ]
}
```

- `tarball` 相对路径按索引文件所在目录解析；
- 解压缓存默认 `<opc-home>/pack-cache`，可用 `--pack-cache` 覆盖；
- 解压拒绝符号链接、硬链接和目录逃逸；
- 显式 `--pack` 仍支持目录或 tarball。

## 发布

```bash
npm run package -- --out artifacts --ref v0.1.0
```

产物：

```text
artifacts/
  opc-maintenance-<version>-<short>.tar.gz
  SHA256SUMS
  release.json
```

`release.json` 固定 `version / ref / commit / tarball / sha256 / minNode`。

## agent-bridge 插件

本仓库同时包含 `packages/agent-bridge-plugin-opc`：agent-bridge 的 OPC 插件包，开发期只以本地包形式使用，
不发布到 npm。插件自行定义
`plugin` 方法并通过 stdio 调用 `opc-maintain`。

```bash
npm run build -w @opc/agent-bridge-plugin-opc
npm run package -w @opc/agent-bridge-plugin-opc -- --out=/tmp/opc-plugin
```

安装后必须在 agent-bridge 中显式配置并批准。推荐从 monorepo 一步完成：

```bash
agent-bridge plugins install opc --yes       # 使用 dist/*.tgz
agent-bridge plugins install opc --dev --yes # 软链源目录，不生成 tgz
```

手动方式：

```bash
agent-bridge plugins list
agent-bridge plugins approve opc --yes
agent-bridge plugins revoke opc
```

批准会显示包名、版本、入口路径、入口 sha256 和“以当前用户权限运行”的风险警告；包或入口变化后批准失效。

## 跨平台验证

已在以下环境完成安装、状态、扫描、删除 dry-run 和卸载验证：

| 环境 | 结果 | 说明 |
| --- | --- | --- |
| WSL2 / Linux | ✅ | `current` 和 skill 使用符号链接 |
| Windows（win32 Node 26） | ✅ | 无符号链接权限时自动回退为复制；路径、opencode 配置、备份目录正常 |

路径判断和 skill 目录哈希使用 `path.relative`，不再硬编码 `/`；Windows 反斜杠路径不会误判。

## 维护工具自身回滚

```bash
npm run drill:rollback
```

演练会：

1. 用当前 `dist` 生成 `0.1.0` 和 `0.0.9` 两个发布包；
2. 解压到独立 vendor 目录；
3. 分别执行 `--version --json`；
4. 用 `0.1.0` 安装最小能力包；
5. 切换到 `0.0.9` 读取同一份 `installed.json`，并执行 forget dry-run。

回滚方式是切换 agent-bridge 的 `maintainer_dir` 到旧 vendor 目录，不需要修改设备安装状态。

## 开发

```bash
npm install
npm run typecheck
npm test
npm run build
```

## 状态

当前处于迁移第一阶段：

- [x] 安装 / 状态 / 回滚代码迁入
- [x] `projects.forget` 实现迁入
- [x] 固定 CLI 入口与 JSON/JSONL 输出
- [x] `scan` 代理到能力包
- [x] 卸载与配置清理（JSON / TOML / DSH 标记块）
- [x] 能力包 tarball 解压与本地索引
- [x] 发布 tarball + `SHA256SUMS` / `release.json`
- [x] `--version --json` 握手（agent-bridge 启动校验）
- [x] agent-bridge 接入（`maintainer_dir` / `pack_dir`）
- [x] 跨平台验证（WSL2 / Windows）
- [x] 维护工具自身回滚演练
- [x] 多能力包组合安装（`packs/<id>/`）
- [x] 新目录灰度：status → install（双包）→ rollback → forget dry-run/apply
- [x] agent-bridge 插件包（stdio、批准绑定版本/sha256）
- [ ] `opc-capabilities` 移除旧安装代码（阶段 3）
