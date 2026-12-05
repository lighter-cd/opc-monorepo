# project.md — opc-capabilities 项目上下文

> Agent 在创建任何变更提案前必须先读本文件，确保提案贴合现状，而不是凭空设计。

## 项目概述

`opc-capabilities` 是 OPC 设备侧能力层。当前同时承担两类职责：

1. **能力实现**：项目扫描 CLI、项目记录清除 CLI、`opc-projects` MCP、编程助手 skills；
2. **生命周期维护**：安装、状态、回滚、卸载、助手配置写入、发布打包与首次引导。

目标定位（本提案要落实）：

> `opc-capabilities` 退化为“编程助手的扩展能力实现”，只产出只读能力包；
> 安装、回滚、卸载、助手配置写入和删除维护由独立的维护工具负责。
> `projects.forget` 是纯确定性代码，不需要 LLM，实现与执行整体归维护工具。

## 当前真实状态（2026-12-02，阶段 3 完成后）

- 能力入口：`src/cli/project-scan.ts`（只读扫描）
- MCP：`src/mcp/server.ts`（`scan_projects` / `capability_status`）
- skill：`skills/project-discovery/`
- 能力包 manifest：`manifest.json`（`schemaVersion: 2`）
- 发布：`scripts/package-pack.mjs`（tarball + `SHA256SUMS` / `release.json`）

已移除：

- `src/core/install.ts`、`src/core/status.ts`、`src/core/manifest.ts`、`src/core/types.ts`
- `src/cli/opc-cap.ts`、`src/cli/project-forget.ts`
- `src/core/forget/`、`src/adapters/assistants/`
- `scripts/bootstrap.sh`、`scripts/uninstall-all.sh`、`scripts/package-release.mjs`
- `skills/opc-capabilities/`
- 维护契约（已迁到 `opc-maintenance`）

安装、状态、回滚、卸载、助手配置写入和删除维护由
`/home/lighter/projects/opc-maintenance` 负责。

## 技术栈

- TypeScript `strict`，ESM（NodeNext，相对导入带 `.js`）
- Node.js ≥ 24
- 运行时零依赖
- 构建：`tsc`；测试：Vitest
- 仓库不提交 `dist/`；制品必须包含构建后的 `dist/`

## 模块地图

| 模块 | 当前职责 | 目标归属 |
| --- | --- | --- |
| `src/core/install.ts` | 安装、回滚、dev 保护、锁 | 维护工具 |
| `src/core/status.ts` | 安装状态 | 维护工具（能力包 MCP 只读兼容） |
| `src/core/manifest.ts` | manifest 校验 | 维护工具 + 能力包 schema |
| `src/adapters/assistants/` | 5 个助手配置写入 | 维护工具 |
| `src/adapters/sessions/` | 会话元数据解析 | 能力实现（保留） |
| `src/core/scan/`、`src/cli/project-scan.ts` | 项目扫描 | 能力实现（保留） |
| `src/core/forget/`、`src/cli/project-forget.ts` | 项目记录清除实现 | 维护工具（整体迁入） |
| `src/mcp/` | `scan_projects` / `capability_status` | 能力实现（保留） |
| `skills/` | 编程助手 skills | 能力实现（保留） |
| `scripts/bootstrap.sh`、`uninstall-all.sh` | 首次引导 / 卸载 | 维护工具 |
| `docs/maintenance-contract.md`、`contracts/` | 维护方法契约 | 维护工具 |

## 关键约束

1. **零运行时依赖**；
2. **不执行任意 shell**：固定入口 + 参数数组；
3. **安装只写 `~/.opc` / `<project>/.opc` 和明确支持的助手配置目录**；
4. **修改助手配置前必须备份；解析失败不得覆盖原文件**；
5. **仓库不提交 `dist/`**，设备不执行 `npm install`；
6. **固定 commit + manifest/sha256 校验**；
7. **扫描只读元数据**：不读 prompt、回复、文件内容、环境变量、令牌、shell history；
8. **删除默认 dry-run**，`apply` 需要审批与本地开关。

## 标准命令

```bash
npm run typecheck
npm test
npm run build
npm run manifest
npm run pack:local
npm run package -- --ref <tag>
```

## 已知未落地项

- 真实设备灰度未完成；
- `opc_hub` 历史项目候选仍来自旧数据，后续可改为维护扩展结果。
