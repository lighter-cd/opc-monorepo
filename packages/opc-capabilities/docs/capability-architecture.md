# 能力架构：能力包与维护工具

> 状态：已实施。`opc-capabilities` 只产出能力包；维护工具独立。

## 1. 职责

| 项目 | 职责 |
| --- | --- |
| `opc-capabilities` | skills、MCP、只读 CLI、能力包 manifest |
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
    mcp/server.js
  skills/
    project-discovery/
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

`opc-capabilities` 只提供 `scan` 等只读实现；`opc-maintenance` 的 `scan` 代理到能力包，
`forget` 使用维护工具自身实现。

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
