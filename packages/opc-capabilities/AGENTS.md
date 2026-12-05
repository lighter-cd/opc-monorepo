# AGENTS.md — OPC Capabilities

> 编程助手能力包：只读扫描、MCP、skills。
> 不负责安装、回滚、卸载、助手配置写入或项目记录删除。

## 规则

- Node.js ≥ 24，TypeScript `strict`，ESM。
- 运行时**零依赖**；MCP 手写 stdio JSON-RPC。
- 只做只读能力；**不得**重新引入安装器、删除实现或助手配置写入。
- 扫描器只读元数据：不读 prompt、回复、文件内容、环境变量、令牌、shell history。
- 仓库不提交 `dist/`；能力包产物必须包含构建后的 `dist/`。
- 能力包 manifest 使用 `schemaVersion: 2`，每个入口固定 sha256；skill 使用目录哈希。
- 输出协议：stdout 只放 `OPC_PROJECT` 哨兵行；日志走 stderr。
- 不猜测未知助手的配置路径。

## 职责边界

| 项目 | 职责 |
| --- | --- |
| `opc-capabilities` | skills、MCP、只读 CLI、能力包 manifest |
| `opc-maintenance` | 安装/状态/回滚/卸载、助手配置、删除维护 |
| `agent-bridge` | 通用扩展信封、权限与执行策略 |
| `opc_hub` | 平台入口、审批、审计、重试 |

维护契约与删除实现不在本仓库。

## 命令

```bash
npm run typecheck
npm test
npm run build
npm run manifest
npm run package -- --out artifacts --ref <ref> --commit <40hex>
```
