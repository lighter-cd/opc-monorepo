# opc-agent — 一页纸总览

`opc-agent` 是一个"一人公司"式的多 Agent 研发流水线 CLI：它驱动 Claude Agent
SDK（默认后端接 DeepSeek），把一个项目依次送过五个工位加工，最终交付可运行的
代码。它既能对一个**已有项目**建立知识库并迭代开发，也能从零**新建项目骨架**，
还保留了一个**自由 prompt** 模式作为普通 AI 助手。

## 心智模型：一条流水线，三个阶段，五个工位

```
  从零 ──▶ [Creator] 骨架 ──▶ 作者填 documents/ ──▶ [Planner] ──▶ [Developer] ──▶ [Reviewer] ──▶ [CI Operator]
            （create 第一段）                        └──────── create 第二段（带需求）─────────┘

  已有代码 ──▶ [Initializer] 合规化 + RAG ──▶（带需求时）[Planner] ──▶ [Developer] ──▶ [Reviewer] ──▶ [CI Operator]
                    （init）                          └──────── init 直接进入迭代，无独立 plan ──────────┘
```

- **两条入口路径，互不相接**：
  - `create`：从零创建。两段式，由目录状态判别——先 scaffold 并提示作者填充
    `documents/architecture.md` 与 `documents/business/README.md`；填好后带需求再调
    `create`，进入 plan → dev → review → ci。（原 `plan` 命令已并入 create）
  - `init`：**已有代码库**的合规化。可带需求，合规化后直接进入迭代，**不再有独立的
    plan 阶段**；不带需求则停在终态（只做合规化）。
  - 两者之后都是 `dev` / `ci` 续跑（中断恢复）。
- **设计文档收敛 + 规划准备**（`creator`，与上面两条并列的第四类入口）：文档末尾
  `## N. 开放问题（待定）` 由作者以缩进 `- re: ...` 答复，`creator <p> converge`
  把它们归并进正文并写入 `documents/adr/`；反复执行直到无待定。`scan` 只读，
  `adr` 只补写 ADR。`creator <p> plan` 为从零项目落地 `.claude/skills` + `CLAUDE.md`
  并调起 claude CLI plan 模式，产出 `.ai/plan.md`（建设计划，供后续「初始代码生成」消费）。
- **五个工位**：Creator / Initializer / Planner / Developer / Reviewer /
  CI Operator（Reviewer 与 CI Operator 复用在迭代阶段）。

## 工位职责表（记这张表就够了）

| Agent | 输入 | 输出 | 一句话职责 |
|-------|------|------|-----------|
| **Creator** | 产品愿景 / 技术选型 | 项目骨架 + 目录 + 文档模板 | "用什么做"（仅 `create`，不装载技能） |
| **Initializer** | 已有代码 | RAG 索引 + `.ai/project.json` | "让 AI 认识项目"（仅 `init`） |
| **Planner** | 需求 + RAG / 设计文档 | 任务计划 + DAG + 成本估算 | "怎么做"（从零项目时依据 `documents/`） |
| **Developer** | 计划 + Skill | 代码变更（每个需求一条 feature 分支） | "去做的" |
| **Reviewer** | 代码变更 | 通过 / 驳回 + 意见 | "守住规范" |
| **CI Operator** | 通过审查的代码 | Docker 镜像 / 测试报告 | "交付并触发 RAG 增量更新" |

## 三种传递物 + 一条循环规则

流水线工位之间只传递三种东西：**计划（Planner 产出）**、**代码（Developer
产出）**、**审查意见（Reviewer 产出）**。

> **唯一循环规则**：Reviewer 驳回 → 回到 Developer 修复（最多 3 次）；CI
> 失败 → 生成一个 Bug 修复任务插到队列头部，回到开发阶段。除此之外，流程是
> 单向串行的。

## 状态落在文件系统（重启可恢复）

所有运行态都写在**目标项目**的 `.ai/` 目录，不写在 opc-agent 自身：

- `.ai/project.json` — 技术栈声明、结构映射 `structureMap`、Skill 列表。
- `.ai/project_context.md` — 给 Planner 看的"导游图"。
- `.ai/rag/index.json` — 文件级关键词 RAG 索引（非向量库）。
- `.ai/pipelines/<pipelineId>.json` — 一条流水线 = 一次 CLI 运行的状态。

> ⚠️ 一个 CLI 实例 = 一批需求。并发跑多个 CLI 互不覆盖（各自一条流水线）；
> 中断后用 `dev` / `ci` 续跑**最近更新的活跃流水线**（`status` 以 `*` 标记）。
> opc-agent 自身的 `.ai/` 与目标项目的 `.ai/` 是**两个独立实例**，不可混用。

## 去哪看细节

| 我想了解 | 看这里 |
|----------|--------|
| 怎么跑起来（命令 + 黄金路径） | [01-QUICKSTART.md](01-QUICKSTART.md) |
| 每个 Agent 的输入/输出/职责、流程图 | [02-WORKFLOW.md](02-WORKFLOW.md) |
| Skill 包规范（`SKILL.md` Schema） | [03-SKILL-SPEC.md](03-SKILL-SPEC.md) |
| RAG 设计与增量更新规则 | [04-RAG.md](04-RAG.md) |
| 三种项目阶段（从零 / 维护 / 接手） | [05-PHASES.md](05-PHASES.md) |
| `.ai` 目录的完整约定（权威契约） | [./agent_struct.md](./agent_struct.md) |
| 为什么这样设计（决策记录） | [adr/](adr/) |

## 设计决策索引（ADR）

- [001 为什么用 CLI 执行](adr/001-why-cli-execution.md)
- [002 为什么先固定工作流](adr/002-why-fixed-workflow-first.md)
- [003 前端范围收缩](adr/003-frontend-scope.md)
- [004 流程即代码（提议中，尚未实现）](adr/004-flow-as-code-planned.md)
