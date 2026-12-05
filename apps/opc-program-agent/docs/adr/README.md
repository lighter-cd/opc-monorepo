# ADR 索引

本目录收录 opc-agent 的关键架构决策记录（Architecture Decision Records）。
编号递增，每篇含「背景 / 备选方案 / 最终选择 / 后果」，按主题检索如下。

| 编号 | 标题 | 日期 | 状态 | 主题 |
| :--- | :--- | :--- | :--- | :--- |
| [ADR-001](001-why-cli-execution.md) | 以 CLI 作为执行入口 | 2026-09-23 | 已接受 | 入口形态：为何用 CLI 而非交互式 Agent |
| [ADR-002](002-why-fixed-workflow-first.md) | 先固定工作流，再谈灵活 Agent | 2026-09-23 | 已接受 | 流水线形态：固定 init→plan→dev→review→ci 优先 |
| [ADR-003](003-frontend-scope.md) | 前端范围收缩 | 2026-09-23 | 已接受（部分仍为愿景） | 前端能力边界与范围裁剪 |
| [ADR-004](004-flow-as-code-planned.md) | 流程即代码（提议中，本版未实现） | 2026-09-23 | 提议中 | 将流程编排外置为可声明配置（尚未落地） |
| [ADR-005](005-convention-files-state-derived.md) | 约定文件由项目状态派生，AGENTS.md 为单一事实来源 | 2026-09-23 | 已接受（已实现） | 目标项目约定文件（AGENTS/CLAUDE/README）由状态派生 |
| [ADR-006](006-feature-branch-idempotent-resume.md) | 目标项目 feature 分支的 idempotent resume 策略 | 2026-09-25 | 已接受（已实现） | 目标项目 Git 分支管理：命名 `feature/<taskId>`、resume 幂等、残留分支、人工 `--reset` 重派 |
| [ADR-007](007-git-ownership-pr-based.md) | 目标项目 Git 职责边界：用户预置远程仓库，Agent 仅管自有分支 + 独立角色 PR 归并 | 2026-09-25 | 已接受（已实现） | 用户前置准备远程/main；DeveloperAgent 仅 push 自有分支、无 main 写权；ReviewerAgent 独立审核并归并；Orchestrator 不直接写 main |
| [ADR-008](008-pr-reviewer-loop.md) | PR 审核角色（codex 驱动）与「开发→提PR→审核→(驳回重做)→再审核」循环 | 2026-09-26 | 已接受（已实现） | 新增第四角色 PrReviewerAgent（codex，独立于 claude）；本地镜像 `.ai/pr-reviews/` + 可选回写 Gitee；归并默认不自动；驳回超 5 轮升 BLOCKED；含「单 PR 建议规模」讨论项 |

## 检索提示

- **故障复盘 / 分支策略 / 重跑 dev 卡住**：见 ADR-006（亦被 `docs/02-WORKFLOW.md` §2.5 小节交叉引用）。
- **Git 职责边界 / 用户 vs Agent / PR 归并 / 远程必需**：见 ADR-007（被 `docs/02-WORKFLOW.md` §2.5「Git 职责边界」小节交叉引用）。
- **PR 自动审核 / codex 独立性 / 驳回重做循环 / 单 PR 规模建议**：见 ADR-008（被 `docs/02-WORKFLOW.md` §2.4 状态机与 `docs/05-PHASES.md` 阶段三交叉引用）。
- **目标项目文档由什么生成**：见 ADR-005。
- **工作流为何是固定的**：见 ADR-002；流程外置为代码的远景见 ADR-004（未实现）。
