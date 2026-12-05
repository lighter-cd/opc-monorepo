# 项目阶段定义

opc-agent 把"和项目打交道"拆成三种阶段。选错阶段 = 把"造项目"和"理解项目"混在
一起，会导致 RAG 语义不稳定、`project_context.md` 失真。先判断你处在哪个阶段，再
选命令。

## 阶段一：从零造项目（`create`）——两段式

- **适用**：目标目录为空或不存在，你只有一个产品想法 / 技术选型。
- **命令**：`opc-agent create <project> ["[id] 需求"|@file]`——**同一条命令，做哪一步
  由目录状态自动判别**（原 `plan` 阶段已并入 create，不再有独立 `plan` 命令）：

  1. **目录不存在 / 为空** → CreatorAgent 只 scaffold：创建目录、`cpSync`
     整个 `templates/`（README stub + `documents/` 文档骨架 + `AGENTS.md` 骨架）到目标
     根、建空 `.ai/`、写最小 `.gitignore`。**不建流水线状态、不装载技能、不建 RAG、
     不做交互式拷问**，只提示作者下一步。
  2. **已 scaffold（非空、无 `.ai/project.json`）+ 带需求** → 规划（识别需求、写技术
     规格、建 DAG、估成本）→ `dev` 派发（→ `dev-worker` 开发+提 PR）/ 用户在平台审查 / `ci`，**一气呵成**。
  3. **已 scaffold 但未带需求** → 提示"文档填好后执行 `create <project> "[id] 需求"`"。
  4. **仅隐藏项（如只有 `.git`）** → 拒绝：不是安全的空目录，不覆盖。
  5. **非空且已合规化（存在 `.ai/project.json`）** → 拒绝并引导走 `init` / `dev` / `ci`：
     create 只用于从零创建，不覆盖既有项目。
- **作者必填**：`documents/architecture.md`（含「技能声明」段）与
  `documents/business/README.md`——它们是从零项目唯一的规划依据（此时无 RAG、
  无 `.ai/project.json`，Planner 依据这两份文档规划）。
- **关键约束**：create 路径**不写 `.ai/project.json`**。从零项目没有代码可摄取，一旦
  伪造 config，`isProjectInitialized` 会误判为已合规化，日后真有代码时 `init` 被跳过。
  Greenfield 的合规化留到 dev 产出代码之后显式跑 `init`。

## 阶段一点五：设计文档收敛（`creator`）——与文档同步进行

- **适用**：任何阶段；文档里还留着 `## N. 开放问题（待定）`。
- **命令**：`scan`（只读列出）/ `plan`（落地 claude 上下文 + 调 plan 模式）/ `converge`（归并已答复 + 写 ADR）/ `adr`（只补 ADR）/ `codegen`（据已验收的 `.ai/plan.md` 播种开发任务）。
- **`codegen` 阶段（从零创建专用，plan 之后）**：把已评审验收的 `.ai/plan.md` 解析成开发任务，**灌入一条新流水线（phase=dev）**，交给后续 `dev` 命令按依赖顺序执行。它本身**不跑重型 dev 循环**——播种与执行解耦，既复用已验证的 `dev`/`review`/`CI` 引擎，也便于在无法跑完整构建的环境里先确认任务拆分。`parsePlanTasks`（`src/utils/plan-md.ts`）只依赖「## 2. 里程碑」里 `Mx-y` 任务编号这一稳定特征，对表头/列数差异鲁棒；依赖按里程碑：M(k) 任务依赖 M(k-1) 全部任务（里程碑内并行、跨里程碑串行）。运行 `opc-agent dev <project>` 即开始写码；`status` 查看进度。
- **`plan` 阶段（从零创建专用）**：为已填好 `documents/architecture.md`（含 `skills:` 声明）
  与 `documents/business/` 的目标项目，先落地 Claude 上下文——把 `vendor/awesome_coding_skills`
  里声明的技能软链到 `<project>/.claude/skills`（优先 `skills_cn`，回退 `skills_en`）、复制
  硬约束 `considerations-cn.md` 到 `<project>/.claude/`、生成 `<project>/CLAUDE.md`（约束 +
  技能路由 + 文档指针）、写 `<project>/.ai/plan-brief.md`（规划任务说明）；**随后直接 spawn
  `claude` CLI（BYOK）的 plan 模式**产出建设计划，落盘 `<project>/.ai/plan.md`。`.claude/skills`
  与 CLAUDE.md 必须在调 claude 之前就绪，使 plan 模式一开始就有技能可用。

- **人类友好任务清单 + 迭代轮次计数器**：`codegen` 播种时、以及每次 `dev` 循环结束，都会通过 `renderPipelineTasksMd`（`src/utils/pipeline-md.ts`）写出/刷新 `<project>/.ai/plan-tasks.md`——按里程碑 M0–M4 分组列出每任务的状态/依赖/说明，头部展示流水线 id、阶段、当前迭代轮次、总体进度，便于人工评审勾对。`PipelineState.round` 为开发迭代轮次计数器（`create` 初始化为 0，每次 `dev` 命令进入 dev 循环时自增），`status` 输出含 `round=N`，用以统计稳定迭代循环进行到第几轮。
  - **修订式而非覆盖（活文档）**：若 `<project>/.ai/plan.md` 已存在（作者已评审、可能用
    `- re:` 回答了待确认项），`plan-brief.md` 进入「修订模式」——把现有草稿列为输入，指示
    claude 在其基础上**吸收 `- re:` 决策、保留作者其它编辑、输出完整修订全文**，再整文件覆盖
    为修订版。所以 `.ai/plan.md` 是可被持续修订的活文档：作者反复「评审 → 回填决策 → 重跑」，
    决策逐次被吸收，而不是每次从零抹掉。claude 在 plan 模式只读取与产出计划，不改项目文件。
  - **可监视**：spawn 为异步流式，claude 的 stderr/输出实时以 `[claude]` 前缀打到 opc-agent
    日志，便于观察工作状态；另设 20min 超时守卫（未登录/卡住时优雅失败，不写 `plan.md`）。
  - **不落流水线状态、不写 `.ai/project.json`**（避免 `isProjectInitialized` 误判或
    `latestActivePipeline` 把它当 dev/ci 续跑目标）。
- **约定**：开放问题一律写在文档末尾的待定小节（每条一个 `-`）；作者答复写成
  **缩进的 `- re: ...` 子项**（可一题多答）。
- **converge 做什么**：把已答复条目改写成规则句插入所属小节 → 从待定小节移除该条目
  → 在 `documents/adr/` 生成 ADR（`adr-<NNN>-<slug>.md`，编号自增、状态已接受）
  → 打印仍未回答的条目，等作者补答后再跑一次，直到没有待定问题。
- **幂等**：已归并条目已从待定小节删除，重复运行不会二次归并；决策台账在
  `<project>/.ai/converge-decisions.jsonl`，`adr` 阶段据此补写，不会重复生成 ADR。

## 阶段二：接入 / 合规化已有项目（`init`）

- **适用**：**已有代码库**，需要建立知识库 / 做 opc-agent 合规化。
- **命令**：`opc-agent init <project> ["[id] 需求"|@file]`（**技能由
  `documents/architecture.md` 的「技能声明」段自动判别，无需 `--skill`**）或
  `--module "backend:...;frontend:..."`（多模块；`--module` 内联技能作为该模块显式
  override）。
- **InitializerAgent 做**：自动判别技能 → 结构校准 → 按 Skill 摄取代码进 RAG → 生成
  `.ai/project.json` + `project_context.md` → **派生约定文件**（AGENTS/CLAUDE/
  CODEBUDDY/README）→ 自验证召回（>80% 角色通过）。`init --docs-only` 仅重跑约定
  文件派生、跳过 RAG 重摄取。
- **产出**：这就是**前置接入阶段**。完成后项目进入"已初始化"状态（`isProjectInitialized`
  检测到 `.ai/project.json` 即视为已初始化），可进入阶段三。
- **与 create 的关系**：两条互不相接的路径——`init` 面向已有代码，**不接在 create
  之后**；从零项目（`create` 路径）产出代码后如需合规化，再显式跑 `init`。
- **带需求直达迭代**：`init <project> "[id] 需求"` 合规化后直接进入
  plan → `dev` 派发（→ `dev-worker` 开发+提 PR）/ 用户在平台审查 / `ci`，**不再有独立的 plan 阶段**；不带需求时 init 停在终态
  （只做合规化）。项目已初始化时带需求则跳过合规化、直接进入迭代。
- **并发保护**：多 CLI 同时 `init` 同一项目用 `.ai/.init.lock`（mkdir 原子锁）互斥；
  后到者发现已初始化则跳过（零 tokens 复用）。
- **多模块**：`--module` 逐模块 init，已初始化的模块跳过复用，聚合根写 `modules[]`
  清单（`projectType: fullstack`）。

## 阶段三：需求驱动迭代（`dev` / `dev-worker` / `ci` / `supervise`）

- **适用**：项目已进入迭代，要继续推进需求。
- **命令族（四角色解耦）**：
  - `dev <project>` — **派发器（短命）**：统计当前存活的 `dev-worker` / `pr-review` 进程数，按 plan 列表顺序给空闲名额
    （`--concurrency N`，默认 1）派发 taskId、spawn `dev-worker` 或 `pr-review`、登记租约，**派完即退出，不等待开发/审核完成**（中断恢复即再次运行 `dev` 补派）。
  - `dev-worker <project> --task <id>` — **执行进程**：一个进程只做一个任务，在确定性 worktree
    `.ai/wt/<id>` 内跑 `DeveloperAgent`（开发 + 自测 + 提 PR），跑完自退；一般由 `dev` 派发器
    detached spawn，不手工直接调用。
  - `pr-review <project> --task <id> [--post] [--merge]` — **审核进程（codex 驱动，独立于开发用的 claude）**：对 `PR_SUBMITTED` 任务取 PR diff，交 codex 审查，落盘 `.ai/pr-reviews/<id>-r<N>.md`，写回 `PR_APPROVED`/`PR_REJECTED`；`--post` 回写 Gitee 评论，`--merge` 审核通过后归并主分支。一般由 `dev` 派发器 detached spawn。
  - `ci <project>` — 续跑构建 + 集成测试 + RAG 增量更新（中断恢复）。
  - `supervise <project>` — 巡检员（长驻）：diff 状态快照、飞书推送事件、终端看板，**只汇报不动手**。
  - `status <project>` — 列出流水线，`*` 标记续跑目标。
- **硬规则**：每条需求**必须自带 `[id]`**（slug），Planner 原样沿用、不得改写；
  代码层仅做容错规整（清洗非法字符、重复追加 `-2` 后缀、依赖引用随 id 修正）。
- **闭环（派发后停下、由用户手工推进）**：每个需求 = 一条 `feature/<id>` 分支；无依赖需求
  可并行（`--concurrency`）；`dev-worker` 在独立 worktree 开发，成功即向远程提 PR，**PR 提出
  成功才标 `PR_SUBMITTED`**（失败按环境/鉴权错误标 `BLOCKED` 待人工，或按网络/超时标 `DEV_ERROR` 可重派，连续 3 次升级 `BLOCKED`）；
  PR 审核由 `pr-review`（codex 驱动，与开发工具链隔离）自动完成，结论 `PR_APPROVED`/`PR_REJECTED`；归并（写 main）由 `pr-review --merge` 或用户在 git 平台手工完成。**全部需求 `PR_APPROVED` 后**由 `CIOperatorAgent`（`ci`）统一跑
  一次 Docker 构建 + 测试，**成功则 RAG 增量更新**，失败则生成 Bug 修复任务回退开发。
  （详见 [02-WORKFLOW.md §2.4 任务状态机](02-WORKFLOW.md) 与 [adr/008-pr-reviewer-loop.md](adr/008-pr-reviewer-loop.md)）。

## 阶段速查

| 我在哪 | 用哪个命令 | 会不会建 RAG |
|--------|-----------|--------------|
| 空目录 / 只有想法 | `create`（先 scaffold，填文档后再带需求调一次） | 否 |
| 已有代码、还没知识库 | `init`（可带需求直达迭代） | 是（全量） |
| 要继续推进需求 | `dev`（派发器，派完即退）/ `dev-worker`（执行进程）/ `supervise`（巡检）/ `ci` | `ci` 成功时增量更新 |
