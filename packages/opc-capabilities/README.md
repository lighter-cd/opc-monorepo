# OPC Capabilities

OPC 的**编程助手能力包**：只读项目扫描 CLI、`opc-projects` MCP 和 `project-discovery` skill。

> 安装、状态、回滚、卸载、助手配置写入和项目记录删除由
> [`opc-maintenance`](https://gitee.com/lighter_cd_admin/opc-maintenance) 负责。
> 本项目不再提供 `opc-cap install/rollback`，也不再包含删除实现。

## 能力

| 类型 | ID | 说明 |
| --- | --- | --- |
| CLI | `project-scan` | 只读扫描编程助手会话元数据，输出 `OPC_PROJECT` JSONL |
| MCP | `opc-projects` | `scan_projects` / `capability_status` |
| skill | `project-discovery` | 指示助手运行扫描并原样输出 |

## 能力包 manifest v2

```json
{
  "schemaVersion": 2,
  "pack": {
    "id": "opc-capabilities",
    "version": "0.2.0",
    "ref": "v0.2.0",
    "commit": "<40-hex>",
    "minNode": "24"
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
      "targets": ["claude-code", "codex", "opencode", "deepseek-harness", "codebuddy"],
      "tools": ["scan_projects", "capability_status"]
    },
    {
      "id": "project-discovery",
      "kind": "skill",
      "version": "0.2.0",
      "path": "skills/project-discovery",
      "sha256": "<dir-sha256>",
      "targets": ["claude-code", "codex", "opencode", "deepseek-harness", "codebuddy"]
    }
  ]
}
```

skill 目录哈希算法：按相对路径排序，对每个文件记录 `path\0sha256\n`，再整体 sha256。

## 使用

```bash
# 项目扫描
opc-project-scan --format jsonl

# MCP server（stdio）
opc-projects-mcp

# 或由 opc-maintenance 安装到助手
opc-maintain install --pack <pack-dir|pack.tar.gz> --ref <ref> --commit <40hex>
```

`capability_status` 只读 `<OPC_HOME>/installed.json`，兼容维护工具写入的 v2 超集。

## 构建与发布

```bash
npm install
npm run typecheck
npm test
npm run build
npm run manifest
```

能力包 tarball：

```bash
npm run package -- --out artifacts --ref v0.2.0 --commit <40hex>
```

产物：

```text
artifacts/
  opc-capabilities-pack-<version>-<short>.tar.gz
  SHA256SUMS
  release.json
```

`release.json` 可直接用于 `opc-maintenance` 的 `pack_index`。

## 不负责

- 安装 / 回滚 / 卸载；
- 写编程助手 skill/MCP 配置；
- 删除项目/session 记录；
- 维护工具自身分发。

这些属于 `opc-maintenance`。设备维护扩展的信封与执行策略属于 `agent-bridge`。

## 安全

- 扫描只读元数据：不读 prompt、回复、工具参数、源文件、环境变量、令牌或 shell history；
- 仓库不提交 `dist/`；发布包必须包含构建后的 `dist/`；
- 能力包不提供任何破坏性入口；
- 每个能力条目固定 sha256，skill 使用目录哈希。
