# AGENTS.md — OpenSpec 使用指令（Agent 必读）

> 本文件是 AI Agent 在 `opc-capabilities` 中使用 OpenSpec 的操作规范。
> 校验脚本：`scripts/validate-openspec.sh`。

## 何时必须走 OpenSpec 流程

| 任务类型 | 是否需要提案 |
| --- | --- |
| 新增/修改能力契约、CLI 命令、安装/删除语义、发布协议 | ✅ 必须 |
| 多文件重构 / 新增项目 / 影响 agent-bridge 或 opc_hub 对接面 | ✅ 必须 |
| 纯 bug 修复（单点、不改行为契约） | 可简化：proposal.md 一段 Why |
| 文档错字、注释、格式化 | ❌ 不需要 |

## 三阶段工作流

### 阶段 1：创建提案（Proposal）

1. 读 `openspec/project.md` + 相关 `openspec/specs/<capability>/spec.md` 现状；
2. 建 `openspec/changes/<change-id>/`（kebab-case、动词开头，如 `extract-maintenance-tool`）：
   - `proposal.md`：`## Why` + `## What Changes` + `## Impact`；
   - `tasks.md`：编号勾选清单（`1.1` / `1.2`…），实施留痕主线索；
   - `design.md`（可选）：非平凡技术决策、schema 草案、备选方案；
   - `specs/<capability>/spec.md`：规格增量，只用 `## ADDED / MODIFIED / REMOVED Requirements`；
3. 运行 `bash scripts/validate-openspec.sh <change-id>` 必须通过；
4. **停下等人工评审**，获批后才可实施。

### 阶段 2：实施（Apply）

1. 严格按 `tasks.md` 顺序执行，每完成一项立即改为 `- [x]`；
2. 偏差处理：发现提案有误 → 回更新 proposal/design 并注明原因，不允许悄悄改；
3. 每轮变更后运行 `npm run typecheck`、`npm test`、`npm run build`；
4. 涉及发布时同时更新 `manifest`、`docs/`、`README.md`。

### 阶段 3：归档（Archive）

1. 把规格增量合并进 `openspec/specs/<capability>/spec.md`；
2. 将 `openspec/changes/<change-id>/` 移入 `openspec/changes/archive/YYYY-MM-DD-<change-id>/`；
3. 确认 specs 与代码实际行为一致。

## 规格文件格式

```markdown
## Purpose

<该能力存在的原因，1-3 句>

## Requirements

### Requirement: 需求名称

系统 SHALL <可验证的规范化描述>。

#### Scenario: 场景名称

- **WHEN** <触发条件>
- **THEN** <预期行为>
```

硬性要求：

- 每个 Requirement 至少 1 个 Scenario；
- 使用 `SHALL`；
- `MODIFIED` 必须给出完整新版 Requirement 全文；
- 增量文件只允许 `## ADDED / MODIFIED / REMOVED Requirements` 三种操作头。

## 本项目的 capability 划分

| capability | 覆盖 |
| --- | --- |
| `capability-pack` | 能力包内容、manifest schema、sha256、构建与校验 |
| `maintenance-tool` | 安装/状态/回滚/卸载、助手配置写入、作用域、备份与安全 |
| `maintenance-contract` | `opc` 扩展方法语义、参数/结果、来源固定与兼容 |

## 红线

- ⛔ 禁止绕过提案实施能力级变更；
- ⛔ 禁止把安装器、助手配置写入重新放回 `opc-capabilities`；
- ⛔ 禁止能力包从 Git 读取未构建的 `dist/`；
- ⛔ 禁止维护工具执行任意 shell 或接受自由 prompt；
- ⛔ 禁止归档时丢失规格增量。
