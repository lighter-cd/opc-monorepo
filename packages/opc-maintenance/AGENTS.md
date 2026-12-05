# AGENTS.md — OPC Maintenance

> 设备维护执行器。只负责生命周期与删除维护，不实现扩展能力。

## 规则

- Node.js ≥ 24，TypeScript `strict`，ESM，运行时零依赖。
- 固定入口 + 参数数组，不执行任意 shell，不接受自由 prompt。
- 能力包必须固定 ref / commit / sha256；不从 Git 读取未构建的 `dist/`。
- 只写 `~/.opc`、`<project>/.opc` 和明确支持的助手配置目录。
- 修改助手配置前备份；解析失败不得覆盖原文件。
- 删除默认 dry-run；`apply` 需要本地 `allow_apply_forget` 与平台审批。
- 不实现具体能力；扫描代理到能力包，删除由本项目自行实现。

## 命令

```bash
npm run typecheck
npm test
npm run build
```
