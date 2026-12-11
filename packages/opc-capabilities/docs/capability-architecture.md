# 能力架构：能力包与维护工具

> 状态：已实施。`opc-capabilities` 只产出能力包；维护工具独立。

## 1. 职责

| 项目 | 职责 |
| --- | --- |
| `opc-capabilities` | skills、MCP、只读 CLI、项目 profile 检测、能力包 manifest |
| `opc-maintenance` | 安装/状态/回滚/卸载、助手配置写入、项目记录删除、维护契约 |
| `agent-bridge` | `plugin` / `plugin_result` 信封、并发/超时/本地开关、调用维护工具 |
| `opc_hub` | 平台提交、审批、审计、重试 |

## 2. 能力包内容

```text
opc-capabilities-pack-<version>-<short>.tar.gz
  manifest.json
  package.json
  README.md
  dist/
    cli/project-scan.js
    cli/project-profile.js
    cli/game-doctor.js
    cli/game-deploy.js
    cli/agent-doctor.js
    cli/c-engine-doctor.js
    cli/c-engine-build.js
    mcp/server.js
  skills/
    project-discovery/
    pixijs/
    unity/<unity-skill-id>/
    mcp-builder/
    c/<c-skill-id>/
    zh-cn/<skill-id>/
    en/<skill-id>/
```

不含：

- 安装器、卸载器；
- 助手配置写入；
- 项目记录删除；
- `bootstrap.sh` / `uninstall-all.sh`。

## 3. 维护流程

```text
opc_hub ──plugin──▶ agent-bridge ──fixed argv──▶ opc-maintenance
                                                         │
                                                         ├─ 校验 pack sha256
                                                         ├─ 解压到 pack-cache
                                                         ├─ 安装到 ~/.opc / <project>/.opc
                                                         ├─ 写助手 skill/MCP 配置
                                                         └─ 执行 projects.forget
```

`opc-capabilities` 只提供 `scan`、`project-profile` 检测、`game-doctor` / `agent-doctor` /
`c-engine-doctor` 只读诊断等实现；`c-engine-build` 是显式 Docker 构建 CLI（默认 dry-run）。
`opc-maintenance` 负责把 profile 选中的 skills/MCP/CLI 安装到全局或项目级，`forget` 使用
维护工具自身实现。

`manifest.profiles` 按项目类型组织能力；`capabilities[].locales` 为同一 skill 提供
`zh-cn` / `en` 两种目录。安装时 `opc-maintain install --profile <id> --locale <lang>`
选择实际安装的内容。

## 4. 能力包来源

维护工具支持：

1. `--pack <dir|tarball>`；
2. `--pack-index <file>`，按 `ref` / `commit` 选择 tarball；
3. 已安装的 `<opc-home>/current`。

索引条目必须包含 `ref`、`tarball`、`sha256`；解压前校验，拒绝链接和目录逃逸。

## 5. 版本

- 能力包 manifest：`schemaVersion: 2`；
- 维护工具契约：`opc-maintenance-v1`；
- agent-bridge 扩展：`opc` v1；
- 维护工具启动时通过 `--version --json` 声明兼容的契约与 manifest 版本。

## 6. 安全边界

- 能力包只读，不持有设备写权限；
- 维护工具集中处理备份、锁、作用域和删除门禁；
- 每个能力入口固定 sha256；发布包固定 commit 与 tarball sha256；
- 设备不执行 `npm install`，不从 Git 读取未构建的 `dist/`。
