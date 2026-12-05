# 计划与设计归档

> 本文件合并归档三份历史设计/计划文档：
> - `spec.md`（文档重组设计提案：为何重组、三层文档原则、五工位心智模型、防遗忘三机制）
> - `plan.md`（多 Agent 流水线演进计划）
> - `plan_claude_code_cli.md`（`query()` 中调用子代理的调研）
>
> 三份源文档的根/原位置均已删除，相关知识沉淀于此，作为本仓库文档与架构的"来龙去脉"索引。

## 1. 文档重组设计提案（来自 `spec.md`）

### 1.1 背景与诊断：遗忘的三个根因

作者重启 opc-agent 时发现规则已遗忘，归结为三点：

| 根因 | 表现 | 解法 |
|------|------|------|
| **规则散落** | 规则写在对话记录、笔记、代码注释里，没有单一入口 | 建立唯一的规则文档源 |
| **规则太多** | 记录了"为什么"和"讨论过程"，而不是"怎么做" | 区分决策记录 vs 操作手册 |
| **缺少地图** | 有零件但没有流程图，不知道从哪开始 | 一张总览图 + 一条黄金路径 |

**结论**：本仓库的实际落地（单一入口 `AGENTS.md` + 总览 `docs/00-OVERVIEW.md` + 黄金路径 `docs/01-QUICKSTART.md` + 决策记录 `docs/adr/`）即针对上述三点的回应。

### 1.2 核心原则：三层文档，各司其职

1. **OVERVIEW（给人看的地图）**——一张图，10 个以内的概念。
2. **QUICKSTART（给人跑的路径）**——复制粘贴就能走通的命令序列。
3. **WORKFLOW / SPEC（给机器和人共看的契约）**——精确定义，Agent 和人都能读。

**ADR 单独成类**：CLI 执行、分三阶段、前端收缩等"决策"而非"操作"，统一放进 `adr/`，让半年后回来看到的是"一条带理由的决策链"而非"一堆规则"。

### 1.3 推荐文档结构（= 已落地的 `docs/` 布局）

```
opc-agent/
├── README.md                 # 30秒讲清楚这是什么（电梯演讲）            → 已实现
├── AGENTS.md                 # 通用工程规范（单一事实来源，跨助手）       → 已实现
├── CODEBUDDY.md              # CodeBuddy 入口（强引用 AGENTS.md）         → 已实现
├── docs/
│   ├── 00-OVERVIEW.md        # 一页纸总览：流程图 + 角色 + 产物           → 已实现
│   ├── 01-QUICKSTART.md      # 黄金路径：5分钟跑通一个任务                → 已实现
│   ├── 02-WORKFLOW.md        # 流程详解：每个 Agent 的输入/输出/职责       → 已实现
│   ├── 03-SKILL-SPEC.md      # Skill 包规范（Schema 定义）               → 已实现
│   ├── 04-RAG.md             # RAG 初始化与增量更新规则                  → 已实现
│   ├── 05-PHASES.md          # 项目阶段定义（从零/维护/接手）             → 已实现
│   ├── plan.md               # 本文件（计划与设计归档）                   → 已实现
│   └── adr/                  # Architecture Decision Records            → 已实现（001–004）
└── skills/                   # 提案设想；实际 Skill 位于
                              # vendor/awesome_coding_skills 与 .claude/skills（见 03-SKILL-SPEC.md）
```

> 偏差：提案设想 `skills/<id>.json`（或 `skill.yaml`）；实现采用 Claude skills 规范的 `SKILL.md` 目录，`SkillManager` 仍兼容旧 JSON（详见 §3 与 `docs/03-SKILL-SPEC.md`）。

### 1.4 心智模型：一条流水线，三个阶段，五个工位

> 把需求像工件一样，依次经过五个工位加工，工位之间的传递物只有三种（计划、代码、审查意见）。

```
                      ┌─ INIT 阶段（一次）─┐
   用户需求 ──→ [Architect] ──→ [Initializer] ──→ 项目骨架 + RAG + Skill
                                              │
                      ── MAINTAIN 阶段（循环）──┘
   用户需求 ──→ [Planner] ──→ [Developer] ──→ [Reviewer] ──→ [CI Operator]
                │  计划文档      │  代码        │  通过/拒绝      │  PR/部署
                └────────── 拒绝则打回 Planner ──┘
```

| 工位 | 输入 | 输出 | 一句话职责 |
|------|------|------|-----------|
| Architect | 产品愿景 | 技术选型 + 骨架 | "用什么做" |
| Initializer | 骨架代码 | RAG + Skill | "让 AI 认识项目" |
| Planner | 需求 + RAG | 任务计划 | "怎么做" |
| Developer | 计划 + Skill | 代码变更 | "去做的" |
| Reviewer | 代码变更 | 通过/驳回 | "守住规范" |
| CI Operator | 通过的代码 | PR / 部署 | "交付" |

> 只有 5 个角色、3 种传递物、1 条循环规则（Reviewer 驳回 → 回到 Planner）。
> 实现映射：提案的 `Architect` → 实际 `Creator`（对应 `create` 命令）；`Initializer`/`Planner`/`Developer`/`Reviewer`/`CI Operator` 与实现的 Initializer/Planner/Developer/Reviewer/CIOperator 一一对应。完整流程见 `docs/02-WORKFLOW.md`。

### 1.5 防遗忘三机制（提案 → 落地状态）

1. **流程即代码**：把工作流抽成 `src/workflow/default.ts` 常量（阶段、工位顺序、驳回路径），文档由脚本从它生成，**代码与文档冲突时以代码为准**。
   → **未实现**。作为正式提案记入 `docs/adr/004-flow-as-code-planned.md`（状态：提议中）。
2. **每个阶段产物落在文件系统**：不让状态只存在于对话/内存，每个工位输出都是文件（`state.json` / `plans/` / `reviews/` / `project.json`）。
   → **已实现**。当前落点为 `<project>/.ai/`（见 `docs/04-RAG.md`、`docs/agent_struct.md`；与提案 `~/.opc-agent/state/` 的全局设想不同，改为项目级以便随项目迁移，见 §3）。
3. **QUICKSTART 是验收标准**：清空记忆，只靠 QUICKSTART 从零跑起来；跑不通就改文档，把文档当作"单元测试"。
   → **已实现机制**。对应 `docs/01-QUICKSTART.md` 的"验收自测"小节。

### 1.6 行动清单（提案 §五 → 执行状况）

1. 写 `00-OVERVIEW.md`（图 + 角色表）和 `01-QUICKSTART.md` —— **已完成**。
2. 把历史决策补录成 3–5 个 ADR —— **已完成**（`adr/001`–`004`）。
3. 把工作流写成 `WORKFLOW` 常量，未来文档由它生成 —— **未实现**（ADR-004 提议）。
4. 加功能前先问"会不会让 OVERVIEW 的图变复杂" —— **持续自律项**。

## 2. 流水线计划评价结论（来自 `plan.md`）

| 计划文件 | 目标 | 落地状况 |
|---------|------|---------|
| `plan.md` | 把简单 CLI 包装器演进为 5 工位流水线（Phase 1–7） | **目标架构已全部落地**。当前 `src/core`、`src/agents`、`src/prompts`、`src/tools`、`src/memory`、`src/utils` 即该计划的产物。原计划为历史设计稿，与实现存在若干演化偏差（见 §3）。 |
| `plan_claude_code_cli.md` | 明确 `query()` 中调用子代理的两条路径 | **已落地**于 `src/agent.ts` 的 `DEFAULT_AGENTS`（researcher/executor/cli/codex）与 `src/cli.ts` 的 `--agent`/`--bare-cli`/`--codex` 开关。设计动机见 §4。 |

已实现部分均已落入文档：`AGENTS.md`（架构与两种 agent 区分）、`docs/02-WORKFLOW.md`（流程）、`docs/03-SKILL-SPEC.md`（技能）、`docs/04-RAG.md`（RAG）。

## 3. 与 `plan.md` 的演化偏差（非"未做"，是有意演化）

- **技能格式**：计划设想 `skills/<id>.json`（JSON 文件）；实现采用 Claude skills 规范的 `SKILL.md` 目录，`SkillManager` 仍兼容旧 JSON。
- **RAG 存储**：计划命名 `vector-db.ts` 并预留 embedding；实现为 `rag-store.ts`——文件级关键词索引（CJK 二元组），无 embedding，`exportJSONL()` 作为向量化迁移出口。
- **状态位置**：计划设想 `~/.opc-agent/state/<project>.json`（全局）；实现为 `<project>/.ai/pipelines/`（项目级，随项目迁移）。
- **CLI 子命令**：计划设想 `dev <task-id>`、`review <pr-url>` 为独立命令；实现中 `dev`/`ci` 是"续跑最近活跃流水线"，`review` 是 dev/review 循环的内部环节（无独立命令）。
- **新增内容**：`codex` 子代理（计划未提及，后续加入）；`create` 命令与多模块 `--module` init（计划未展开）。

## 4. 设计要点（来自 `plan_claude_code_cli.md`）

- **两条调用路径**：
  1. Agent 工具 —— SDK 内置 subagent session，受 `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH`（默认 3 层）限制，**无 fork-bomb 风险**；
  2. Bash 调独立 `claude` 进程 —— 重量级任务，但需提防递归。
- **`cli` / `codex` 默认关闭**：因其启动全新 OS 进程、可能再次调 `claude` 造成递归 fork-bomb；仅 `--bare-cli` / `--codex` 显式启用，且 prompt 硬编码 `--bare --allowedTools` 防止嵌套。
- **`researcher` / `executor` 默认启用**：轻量子代理，上下文隔离、零额外 CLI 二进制依赖。

## 5. 真正"未实现为原描述"的条目（待排期 / 有意不做的）

- **`dev <task-id>` 独立运行单条开发任务**：当前 `dev` 续跑整条流水线，不支持按 task-id 单跑。
- **`review` 独立 CLI 命令**：审查内置于 dev/review 循环，无对外命令。
- **RAG 向量化（embedding）**：仍为关键词索引；`exportJSONL()` 已预留迁移出口，但 embedding 接入尚未排期。
- **技能仅 JSON 单一格式**：已扩展为 `SKILL.md` + 旧 JSON 兼容，计划中的纯 JSON 形态不再适用。
- **流程即代码（WORKFLOW 常量 + 文档生成器）**：见 §1.5.1，ADR-004 提议中，本版未实现。

## 6. 相关文档

- 文档重组提案的落地结果：`README.md`、`AGENTS.md`、`CODEBUDDY.md`、`docs/00-OVERVIEW.md`、`docs/01-QUICKSTART.md`
- 架构与流程：`docs/02-WORKFLOW.md`
- 技能规范：`docs/03-SKILL-SPEC.md`
- RAG 设计：`docs/04-RAG.md`
- 阶段定义：`docs/05-PHASES.md`
- 决策记录（含流程即代码提案）：`docs/adr/`（`001`–`004`）
