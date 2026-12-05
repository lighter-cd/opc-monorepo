# changes/ — 变更提案

活跃提案放 `<change-id>/`（kebab-case、动词开头），完成后归档到
`archive/YYYY-MM-DD-<change-id>/`。

## 提案内文件

| 文件 | 必需 | 内容 |
| --- | --- | --- |
| `proposal.md` | ✅ | `## Why` / `## What Changes` / `## Impact` |
| `tasks.md` | ✅ | 编号勾选清单（完成一项勾一项） |
| `design.md` | 可选 | 技术决策、schema 草案、备选方案 |
| `specs/<capability>/spec.md` | 能力变更时 ✅ | 规格增量 |

## 校验

```bash
bash scripts/validate-openspec.sh
bash scripts/validate-openspec.sh <change-id>
```

## 已有提案

| change-id | 状态 | 说明 |
| --- | --- | --- |
| `extract-maintenance-tool` | 已通过，待实施 | 拆分只读能力包与独立维护工具（D1=B，D2=forget 整体迁入） |
