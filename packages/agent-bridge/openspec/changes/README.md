# changes/ — 变更提案

活跃提案放 `<change-id>/`（kebab-case 动词开头），完成后归档到 `archive/YYYY-MM-DD-<change-id>/`。

## 提案内文件

| 文件 | 必需 | 内容 |
| --- | --- | --- |
| `proposal.md` | ✅ | `## Why` / `## What Changes` / `## Impact` |
| `tasks.md` | ✅ | 编号勾选清单（实施留痕主线索，完成一项勾一项） |
| `design.md` | 可选 | 非平凡变更的技术决策与备选方案 |
| `specs/<capability>/spec.md` | 能力变更时 ✅ | 规格增量（`## ADDED/MODIFIED/REMOVED Requirements`） |

## 流程与格式

见 `../AGENTS.md`（三阶段工作流）与 `.harness/skills/openspec-workflow/references/`。

## 校验

```bash
npm run openspec:validate                     # 全部活跃提案
bash .harness/skills/openspec-workflow/scripts/validate-change.sh <change-id>
```

## 归档纪律

`archive/` 只增不改 —— 归档目录是历史留痕，任何人不允许修改已归档提案的内容
（`pre-action-check.sh` 与 `post-change-gate.sh` 双重拦截）。

## 已有提案

| change-id | 状态 | 说明 |
| --- | --- | --- |
| `2026-12-02-add-device-maintenance-extension` | 已归档 | 通用 `device-maintenance` 扩展信封与能力协商 |
| `2026-12-02-add-opc-maintenance-adapter` | 已归档 | OPC 非 LLM 维护执行器、权限与配置 |
| `2026-12-03-add-plugin-system` | 已归档 | 通用 plugin 协议、批准机制、stdio 宿主与 OPC 插件包 |
