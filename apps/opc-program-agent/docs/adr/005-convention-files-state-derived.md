# ADR-005: 约定文件由项目状态派生，AGENTS.md 为单一事实来源

| 元信息 | 值 |
| :--- | :--- |
| 编号 | ADR-005 |
| 日期 | 2026-09-23 |
| 状态 | 已接受（已实现） |
| 相关 | ADR-004（理念衔接：文档由代码/状态派生，而非手工副本） |

## 背景

目标项目需要三份"给 AI 看的工程约定"文件（`AGENTS.md` 通用规范、`CLAUDE.md` /
`CODEBUDDY.md` 工具专属壳）与一份 `README.md`。此前存在三个问题：

1. **模板是孤儿**：`templates/` 目录在代码中零引用，`docs/agent_struct.md` §7.5 描述的
   文档生成从未落地。
2. **手写必然漂移**：若约定文件靠手写或一次性模板填充，技术栈、技能、约束变更后文档
   会与项目实际不一致（即 ADR-004 描述的同一类漂移，只是范围缩小到目标项目）。
3. **重复散落**：三个工具壳各写一份规范 = 三处维护、三处漂移风险。

同时 CLI 存在 `--skill` 交互式"拷问"推荐技能，用户明确要求当前版本去除交互式问答、
技能改由项目自身文档自动判别。

## 备选方案

- 方案 A：目标项目只复制静态模板（含 `{{占位符}}`），由人工后续补齐。成本最低，但漂移与
  "占位符永远没人填"的问题不变。
- 方案 B：**状态派生**——约定文件的每个章节都由 `init` 读取当前项目状态合成：
  architecture.md 技术栈段、init 自动判别出的 skills、`.ai/project.json` 的
  constraintsPath、`.ai/project_context.md`。模板退化为"章节骨架 + 每节生成规则"。
- 方案 C：由 LLM 在 init 时生成约定文件内容。灵活，但不可复现、成本高，且会引入
  幻觉式的架构结论。

## 最终选择

**方案 B（已实现）**。决定：

1. **`AGENTS.md` 是目标项目的单一事实来源**；`CLAUDE.md` / `CODEBUDDY.md` 为**薄壳**，
   仅含 `@AGENTS.md` 强引用 + 工具专属说明（CLAUDE.md 验证命令；CODEBUDDY.md 称呼
   "机哥"）。照搬 opc_agent 自身 `CODEBUDDY.md` 的模式。
2. `src/agents/convention-files.ts` 是**纯确定性**生成器（不调 LLM），init 的
   **阶段 6** 调用，覆盖写入 AGENTS/CLAUDE/CODEBUDDY/README。
3. **可重新派生（防漂移）**：每次 init 都重新生成；额外提供 `init --docs-only`
   仅重跑派生、跳过昂贵 RAG 重摄取。
4. **`create` 收紧为最小骨架**：`cpSync` 整个 `templates/`（README stub + `documents/`
   骨架 + AGENTS.md 占位）+ 空 `.ai/` + `.gitignore`。**不生成代码脚手架、不 symlink/装载
   技能、不做交互式问答**。
5. **技能自动判别**：`InitializerAgent.detectSkills` 优先读 `documents/architecture.md`
   的「技能声明」段，退化时按技术栈关键词对 `SkillManager.listSkills()` 打分；`--skill`
   从 CLI 移除。

## 后果

**正面**：文档与项目状态天然一致；三份工具壳不存在重复维护；用户只需填一份
`documents/architecture.md`（既作为技能判别依据，也作为规划的设计简报）；无交互式问答。

> **后续修订（2026-09-23）**：`plan` 已并入 `create`，`run` 已移除；从零项目规划时的
> 设计简报仍是这两份文档（`documents/architecture.md` + `documents/business/README.md`），
> 且此时无 `.ai/project.json`、无 RAG，规划依据完全来自文档。

**代价 / 权衡**：

- `detectSkills` 的关键词推断路径（无声明时）是启发式，可能误判——文档已提示用户显式
  声明技能，声明优先。
- `init` 会**覆盖**目标项目已有的 `AGENTS.md` / `README.md`。这是有意的（单一事实来源
  由派生产出），但若用户此前手写过这些文件，内容会被替换为派生版本；用户自定义内容应放在
  `documents/` 下而非直接改 `AGENTS.md`。
- `templates/AGENTS.md` 只是骨架占位，会在 `init` 时被真实派生内容覆盖。
- 本版未落实 ADR-004 的 `WORKFLOW` 常量生成器，仅实现了"目标项目文档由状态派生"这一
  轻量形态。
