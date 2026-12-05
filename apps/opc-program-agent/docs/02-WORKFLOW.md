# 一人公司自动化软件研发流程说明书
## 1. 概述
本流程旨在利用 Claude Agent SDK 实现单人公司背景下的全自动软件研发流水线。流程遵循“初始化-规划-开发-集成”的宏观串行逻辑：新项目在进入规划之前，先由 `InitializerAgent` 完成初始化（建立知识库与项目映射），已初始化项目可直接进入规划；开发阶段引入并行处理机制以提高效率。知识库管理贯穿全流程，采用“初始全量建立 + 日常增量更新”的策略，保证长期迭代的一致性。

> 关于 `.ai/` 的目录语义与边界（哪个目录的 `.ai/` 归谁、与 `.claude/skills/` 的关系），
> 见权威契约 [./agent_struct.md](./agent_struct.md)，本文不再复述。
> 关于命令用法与示例，见 [01-QUICKSTART.md](01-QUICKSTART.md)。
> 关于目标项目 Git 分支管理策略（命名 `feature/<taskId>`、resume 幂等、残留分支、人工 `--reset` 重派），
> 见 [adr/006-feature-branch-idempotent-resume.md](adr/006-feature-branch-idempotent-resume.md)。

### 工位职责一览（输入 / 输出 / 职责）

| 工位 | 触发命令 | 输入 | 输出 | 一句话职责 |
|------|----------|------|------|-----------|
| **CreatorAgent** | `create`（第一段：目录为空时） | 产品愿景 / 技术选型 | 项目骨架 + 目录 + 文档模板 | 从零造容器，不做项目理解、不建 RAG、不装载技能 |
| **InitializerAgent** | `init` | 已有代码 + Skill | RAG 索引 + `.ai/project.json` + `project_context.md` | 让 AI 认识项目（校准→摄取→综合→自验证） |
| **PlannerAgent** | `create`（第二段，带需求）/ `init`（带需求） | 需求 + RAG + `.ai`（从零时只有 `documents/`） | 任务计划 + DAG + 成本估算 | 拆需求、辨依赖、估成本 |
| **派发器 Dispatcher** | `dev` | 进行中的流水线 + 存活 worker 数 | 若干已 spawn 的 dev-worker 进程 | 按 plan 顺序给空闲名额派 taskId、登记租约、立即退出（派发后停下） |
| **DeveloperAgent** | `dev-worker`（由派发器 spawn 的执行进程） | 计划 + Skill + 同一 worktree 的续接会话 | 代码变更（每需求一条 `feature/<taskId>` 分支）+ PR | 单任务编码、自测、**提出 PR**，PR 提出成功才标 `PR_SUBMITTED` |
| **PrReviewerAgent** | `pr-review`（由派发器 spawn，codex 驱动，独立于 claude） | 已提 PR 的 diff + 上一轮报告 | `approved`/`changes_requested` + 问题清单 + 本地报告 `.ai/pr-reviews/<id>-r<N>.md` | 对 PR 做独立审查（与开发工具链隔离，避免思路同质化），结论写回 `PR_APPROVED`/`PR_REJECTED`，可选回写 Gitee 评论；归并默认不自动触发 |
| **ReviewerAgent** | 仅审核通过后的归并（`mergePr`） | 通过审查的代码 | 归并进 main 并推送 | 持有 main 写权限、与开发/审查角色严格分离；默认不自动归并，需显式 `--merge` 或人工在平台侧合并 |
| **CIOperatorAgent** | `ci` | 通过审查的代码 | Docker 镜像 / 测试报告 | 构建、集成测试、触发 RAG 增量更新 |
| **巡检员 Supervisor** | `supervise` | 流水线状态快照 | 飞书推送 + 终端看板 | 长驻：diff 快照识别新派发/完成/失败/异常/进程死亡/停滞，**只汇报不动手** |

> **执行层四角色（dev / dev-worker / pr-review / supervise）**：`dev` 是短命派发器（派完即退，不做开发）；
> `dev-worker` 是一个进程只做一个任务的执行体（跑完自退）；`pr-review` 是 codex 驱动、与 claude 工具链独立的
> 审核进程（跑完自退）；`supervise` 是长驻巡检员（仅汇报）。
> 四者解耦——用户分批运行 `dev` 派发、`ci` 构建、在平台上审查合并，进度靠 `supervise` 或
> `npm run todo -- <项目> --watch` 观察。详见下文「阶段二」与各命令说明。
>
> 单一推进规则（新状态机，详见 §2.4）：dev-worker 失败 → 按硬/软错误标 `BLOCKED`（待人工）或 `DEV_ERROR`（可重派，连续 3 次升级 `BLOCKED`）；
> 提 PR 后由派发器派 `pr-review` 审核：通过→`PR_APPROVED`（DAG 完成态、父任务方可派发），驳回→`PR_REJECTED`（再次派发 dev-worker 重做，形成「开发→提PR→审核→(驳回重做)→再审核」循环，驳回超 `REVIEW_MAX_ATTEMPTS`(5) 轮升级 `BLOCKED`）。
> CI 失败 → 生成 Bug 修复任务插队头，回退到开发阶段。
> 其余流程单向串行。

## Agent 分层与职责边界
在真实执行中，`create` 与 `init` 是**两条互不相接的路径**，不应混为一谈：前者“从零造容器”，后者“理解并合规化已有代码”。若不分层，容易出现“创建项目的动作”和“理解项目的动作”混在同一个初始化过程里，最终导致 RAG 语义不稳定、project context 失真，以及 backlog/skill 管理混乱。

规划（原 `plan` 命令）已并入两条入口：`create`（从零，第二段）与 `init`（已有代码，
带需求时直达迭代）——**不再有独立的 plan 阶段**。

### 1.5.1 CLI 层：命令编排与参数校验
`CLI` 层纯粹负责分发命令与安全校验，不直接承担业务认知工作：

- 解析 `create/init/dev/ci/status` 命令
- 校验参数、路径、目录状态、需求 id
- 选择调用不同的 agent / orchestrator
- 维护用户可见的 command UX

此层不负责代码理解，也不负责 RAG 建设。

### 1.5.2 CreatorAgent：创建项目骨架
`CreatorAgent`（推荐新增）负责“从无到有”创建项目容器，核心目标是：让目标目录存在，并具备最小可运行骨架。

它的职责包括：

- 创建项目目录（安全检查：空目录/非空目录/隐藏文件目录分别按规则处理）
- 生成基础模板文件（如 `package.json`、`src/`、`README.md`、`.gitignore` 等）
- 生成最小可运行入口
- 从 `templates/README.md` 生成目标项目根目录 `README.md`
- 从 `templates/documents/README.md` 初始化目标项目 `documents/README.md`
- 初始化目标项目根目录的 Claude Code 约定文件 `CLAUDE.md`
- 安装/链接选定 skill 至目标项目的 `.claude/skills`
- 允许在 `create` 时按需选择 skill，但不做业务分析

`CreatorAgent` 的关键特征：

- 只负责“有项目”
- 不负责“理解项目”
- 不负责“构建知识库”
- 不负责“规划需求”

`CreatorAgent` 的文档初始化只负责复制模板、替换创建阶段已经确认的字段并保留未确认占位符。它不应臆造技术架构、API、数据模型或业务规则；这些内容由后续 ARCH/DESIGN 阶段填充。`CLAUDE.md` 只记录目标项目的工程约定、文档入口和当前已确认的创建结果，不承载 `.ai/` 运行状态。

### 1.5.3 InitializerAgent：接入已有项目并建立知识库
`InitializerAgent` 负责“项目初始化/接入”，它只在项目已存在或已完成 scaffold 后起作用。它的职责包括：

- 项目结构校准：扫描实际目录并与 skill 规则比对
- 目录映射：生成 `structureMap`，记录标准路径与实际路径偏差
- 多技能合并：并行技能具有等价地位，不按优先级强行覆盖，而按确定性规则合并
- 上下文感知摄取：从代码文件中抽取摘要并入库，带上 `skillId` provenance
- 生成 `.ai/project.json` 与 `project_context.md`
- 执行自验证，确保 RAG 召回有效

它的关键特征：

- 只负责项目理解与知识建立
- 不负责生成初始骨架
- 不负责需求规划
- 不负责代码实现

### 1.5.4 PlannerAgent：计划与约束
`PlannerAgent` 在两条入口下被调用（`create` 第二段 / `init` 带需求）：

- 读取 `.ai/project.json` 与项目上下文（**软依赖**：从零项目尚无 config，此时
  依据 `documents/architecture.md` 与 `documents/business/README.md` 规划）
- 检索 RAG
- 分解需求列表
- 识别依赖关系
- 生成 DAG 与成本估算

### 1.5.5 Orchestrator / Developer / Reviewer / CIOperator
这些组件负责执行阶段：开发、审查、构建与验收；它们依赖前置初始化和规划，不负责创建/接入项目的基础动作。

### 1.5.6 command-level 语义对照

| 命令 | 对应职责 | 主要动作 |
|------|----------|----------|
| `create`（目录为空） | CreatorAgent | 生成项目骨架、模板、目录；提示作者填充设计文档 |
| `create`（已 scaffold + 需求） | PlannerAgent → Developer/Reviewer/CIOperator | 需求拆分、依赖分析、成本评估 → 开发闭环 |
| `init`（无需求） | InitializerAgent | 扫描、归档、摄取、生成 `.ai` 和 RAG（合规化终态） |
| `init`（带需求） | InitializerAgent → PlannerAgent → 执行链 | 合规化后**直接进入迭代**（无独立 plan 阶段） |
| `dev` | 派发器 Dispatcher | 统计存活 worker，按 plan 顺序给空闲名额派 taskId、spawn `dev-worker`、登记租约，**派完即退出**（不开发） |
| `dev-worker <项目> --task <id>` | DeveloperAgent（执行进程） | 在 `.ai/wt/<id>` 跑单任务开发 + 自测 + 提 PR，跑完自退；由派发器 detached spawn，一般不手工直接调用 |
| `ci` | CIOperatorAgent | 续跑构建 + 集成测试 + RAG 增量更新（中断恢复） |
| `supervise` | 巡检员 Supervisor | 长驻 diff 状态快照，飞书推送事件 + 终端看板，**只汇报不动手** |

因此，`create` 与 `init` 不是同一件事：前者是“创建容器”，后者是“理解并接入已有代码”，
**两条路径互不相接，init 不接在 create 之后**。原 `plan`、`run` 命令已由这两条入口
取代。如果把它们混在同一个初始化 agent 里，职责边界就会模糊，后续的 agent 选择、
项目拆分和技能安装都会失真。

## 2. 核心流程阶段
### 阶段零：项目初始化
*   **触发条件**：已存在项目或已完成 scaffold 的项目首次接入系统（输入项目根目录路径；**技能由 `documents/architecture.md` 的「技能声明」段自动判别，无需 `--skill`**——多个技能**并列引用、无主次之分**）。
*   **注意**：这是**已有代码库**的接入路径，与 `create`（从零）互不衔接——从零项目走
    `create` 两段式，产出代码后**如需**合规化再显式跑 `init`。`create` 不承担 RAG
    初始化职责，`init` 也不承担模板生成职责（但 `init` 会基于状态**派生**约定文件
    AGENTS/CLAUDE/CODEBUDDY/README 覆盖 create 复制的骨架）。
*   **执行者**：`InitializerAgent`
*   **核心理念**：**Skill-Driven Parsing（技能驱动解析）**。普通 RAG 是“盲目的”，看到代码猜它是干嘛；`InitializerAgent` 是“带着眼镜”看代码——它知道项目遵循何种框架规范，看到 `src/routes.php` 就知道这是路由定义，而不是普通的配置文件。
*   **核心动作**（校准 -> 摄取 -> 综合 -> 验证）：
    1.  **结构校准**：读取 Skill 定义的标准目录结构，扫描实际项目文件树，比对并建立“标准路径 -> 实际路径”映射表；若标准结构缺失或改名（如 `/src/Action` 改成了 `/src/Handlers`），记录差异并更新上下文。这步确保了 Agent 不会因为微小的目录差异而迷路。
    2.  **技能自动判别与合并（多技能并列）**：技能**不再由命令行 `--skill` 传入**——`InitializerAgent.detectSkills` 优先读取 `documents/architecture.md` 的「技能声明」段（YAML `skills:` 或 `## 技能声明` 列表），无声明时按技术栈关键词（`package.json` / `composer.json` 依赖包名）对 `SkillManager.listSkills()` 打分推断。判别出的多个技能地位并列、无主次——结构规则与角色提示按键合并（重复键由**后声明者覆盖**，确定性规则而非优先级）、约定与摄取优先级去重保序；结果写入 `.ai/project.json` 的 `skillIds`。
    3.  **上下文感知摄取**：按优先级遍历文件（先业务逻辑，后配置）；对每个文件加载其在 Skill 中的“角色提示”（如“这是一个 Cycle ORM Entity 文件，专注于数据库表结构定义”），由 LLM 按规范解读生成摘要；再切片、入库，并携带 Skill 上下文标签——其中 `skillId` 记录该文件角色提示的**出处技能**（provenance），多技能项目可溯源每个 chunk 由哪份技能规范解释。利用 Skill 先验知识可极大提高摘要准确度与检索召回率。
    4.  **综合上下文**：生成给 `PlannerAgent` 看的“导游图”——项目摘要 `project_context.md`（如“本项目把 DTO 放在 `/src/Dto`，虽然 Skill 建议放 `/src/Response`，但本项目采用了前者”）与项目配置文件 `.ai/project.json`（含 `structureMap`、`customConventions`、`skillIds` 技能全集）。
    5.  **自我验证**：随机生成测试问题（如“用户注册接口在哪里？”）检索 RAG，结果相关性未达阈值（> 0.8）则调整参数重新摄取，确保 RAG 建立正确。
    3.  **综合上下文**：生成给 `PlannerAgent` 看的“导游图”——项目摘要 `project_context.md`（如“本项目把 DTO 放在 `/src/Dto`，虽然 Skill 建议放 `/src/Response`，但本项目采用了前者”）与项目配置文件 `.ai/project.json`（含 `structureMap`、`customConventions`）。
    4.  **自我验证**：随机生成测试问题（如“用户注册接口在哪里？”）检索 RAG，结果相关性未达阈值（> 0.8）则调整参数重新摄取，确保 RAG 建立正确。
*   **产出物**：
    *   初始化完成的向量数据库（RAG）。
    *   项目配置文件 (`.ai/project.json`)。
    *   项目上下文摘要 (`project_context.md`)。
*   **与主流程的关系**：本阶段是**前置接入阶段**。已初始化项目（存在 `.ai/project.json`）可直接进入阶段一；阶段一的规划检索依赖本阶段的产出，阶段三的知识库更新是本阶段全量初始化的延续。

### 阶段一：项目规划与评估
*   **触发条件**：输入需求文档——单个需求文本，或 `@file` 需求列表（`##` 标题 / `---` / 编号列表分隔的多个需求）。**每条需求必须自带 `[id]` 标记**（小写字母/数字/连字符 slug，如 `[user-register]`），未携带则 CLI 报错退出。
*   **执行者**：`PlannerAgent`
*   **核心动作**：
    1.  **知识检索与验证**：查询 RAG 知识库（由阶段零 `InitializerAgent` 建立）了解项目现状，读取 `.ai/project.json` 获取结构映射与项目约定，并利用工具（如读取文件）验证关键信息的准确性。
    2.  **需求识别**：从需求文档中识别**所有独立需求**（`##` 标题 / `---` / 编号列表分隔），为每个需求编写技术规格（涉及文件、改动范围、接口约定）——**一个需求 = 一个开发单元**。**id 归需求输入所有**：每条需求在输入中自带 `[id]` 标记（CLI 校验，未携带报错退出），Planner 只做**透传**（原样沿用、不得改写）；代码层保留确定性规整作容错：非法字符清洗、重复 id 追加 `-2` 后缀、依赖引用随 id 修正。
    3.  **依赖分析**：识别需求间的先后依赖，构建需求级 DAG——无依赖的需求可并行开发。
    4.  **成本预估**：输出 T-Shirt 级别的时间估算和 Token 成本估算。
*   **产出物**：
    *   需求计划列表（每个含输入声明的 id、技术规格与依赖）。
    *   需求间依赖关系图（DAG）。
    *   成本与工时预估报告。
### 阶段二：并行开发与代码审查
*   **触发条件**：收到阶段一的需求计划列表（已 seed 进流水线状态）。
*   **执行者（三角色解耦）**：
    *   **派发器 `dev`**（用户手工运行，短命）：统计当前存活的 dev-worker 数量，按 plan 列表顺序给空闲名额（`--concurrency N` 默认为 1）逐个派发 taskId，spawn 独立的 `dev-worker` 进程并登记租约，**做完即退出，不等待 worker**。
    *   **执行进程 `dev-worker`**（一个进程只做一个任务）：在**确定性 worktree** `.ai/wt/<taskId>` 内运行 `DeveloperAgent`，跑完自退。
    *   **巡检员 `supervise`**（可选，长驻）：diff 状态快照，飞书推送事件，只汇报不动手。
*   **核心动作**：
    1.  **需求分发（派发器）**：`dev` 按 plan 顺序取前 `N - 存活` 个可派发任务（可派发判定见下文 §2.5），spawn `dev-worker`；已有 owner 存活的任务**不会重复派发**（租约 `owner = {pid, host, startedAt, heartbeatAt}`），彻底消除「两个 dev 抢同一 taskId 目录」。
    2.  **开发（dev-worker 内）**：`DeveloperAgent` 在 `.ai/wt/<taskId>` 工作——独立 feature 分支 + 独立 git worktree，文件系统级隔离，互不踩踏。开发微循环：读计划/技术规格 → 生成简短 Design Doc（无需审核）→ 编写代码 → 执行本地单元测试 → 提交到 `feature/<taskId>` 并 `push` 远程。
        *   **会话续接**：任务重派时 `dev-worker` 复用同一 worktree（cwd 不变）并带上轮 `sessionId`，Claude 会话按 cwd 归档，从而续接原会话而非从零开始；`sessionId`/`workDir` 在重派时**不被清除**。
        *   **脏工作树保底**：启动前若 worktree 已有未提交内容（上轮崩溃残留），先以 `wip: <taskId> 执行前落盘` 提交并推送到远程 `feature/<taskId>`，避免上轮产出被覆盖或回滚丢失。
    3.  **提出 PR（dev-worker 内，`PR_SUBMITTED` 的充要条件）**：开发成功后，按远端 host 自动选择 PR 实现（`src/tools/pr.ts` 的 `createPrProvider`：gitee.com → Gitee v5 API、github.com → GitHub、其它 → 自建 Gitea 风格需配 `OPC_GIT_API_BASE`/`OPC_GIT_TOKEN`）提出 PR。**只有 PR 提出成功才标 `PR_SUBMITTED`**；否则按失败分级——环境/鉴权错误（无令牌/401/403/404）标 `BLOCKED` 待人工，网络/超时等可重试错误标 `DEV_ERROR`（连续 3 次升级 `BLOCKED`）。PR 地址记入 `prUrl`。
    4.  **PR 审核（独立角色 pr-reviewer / codex 自动完成，见 [adr/008](adr/008-pr-reviewer-loop.md)）**：派发器检测到 `PR_SUBMITTED` 即 spawn `pr-review` 进程，由 codex 基于 PR diff（或本地 git diff 兜底）做独立审查，产出 `approved`/`changes_requested` 结论 + 问题清单，落盘本地镜像 `.ai/pr-reviews/<id>-r<N>.md`（重做轮与人工复核的权威输入），可选回写 Gitee 评论。通过→`PR_APPROVED`（DAG 完成态），驳回→`PR_REJECTED` 并由派发器再次派发 dev-worker 重做（重做轮读取本地报告作为修复依据）。**归并（写 main）默认不自动触发**：需显式 `pr-review --merge` 或用户在 Gitee/GitHub 上手工合并；驳回超 `REVIEW_MAX_ATTEMPTS`(5) 轮升级 `BLOCKED`。
*   **产出物**：
    *   目标仓库的 `feature/<taskId>` 分支 + 已推远程的提交。
    *   已提出的 PR（地址记 `prUrl`）；审查/合并由平台侧完成。
    *   （可选）`BLOCKED`/`FAILED` 任务的状态与错误日志，供 `supervise`/todo 看板展示。
### 阶段三：构建、集成与维护
*   **触发条件**：**所有需求的 PR 全部通过审查并合并**（不对单个需求重复 CI）。
*   **执行者**：`CIOperatorAgent`
*   **核心动作**：
    1.  **环境构建**：基于主分支代码（含全部已合并需求）构建 Docker 镜像。
    2.  **集成测试**：启动容器，运行 API 测试和端到端测试。
    3.  **回归测试**：验证核心功能未被破坏。
*   **分支逻辑**：
    *   **成功路径**：
        *   输出 Docker 镜像和访问 URL。
        *   **触发知识库增量更新**：将本次代码变更增量更新至 RAG 知识库（与阶段零 `InitializerAgent` 的全量初始化形成“初始全量 + 日常增量”闭环）。
        *   流程结束。
    *   **失败路径**：
        *   捕获错误日志。
        *   生成“Bug 修复任务”，插入任务列表头部。
        *   **回退至阶段二**：指派 Agent 进行修复。
---
## 2.4 任务状态机（10 态）
三角色（dev 派发器 / dev-worker 执行器 / pr-reviewer 审核器 / supervise 巡检员）各自只改自己负责的若干状态；
状态转移全部以 `Task.status` 单一事实来源落地到 `<project>/.ai/pipelines/<pipelineId>.json`，进程崩溃可续跑。

### 状态清单（emoji 短标识 + 图例）
| 状态 | emoji | 含义 / 归属角色 |
|------|-------|----------------|
| `TODO` | ⚪ | 待办（种子 / `--reset` 后） |
| `ASSIGNED` | 🟡 | 已分配（派发器 spawn 了执行/审核进程，租约已写） |
| `DEVELOPING` | 🔵 | 编码中（dev-worker 进入 develop） |
| `DEV_ERROR` | 🟠 | 编码软失败（可重派；连续 `MAX_DEV_ATTEMPTS`(3) 次 → `BLOCKED`） |
| `SELF_TESTED` | 🟣 | 开发自测通过，待提 PR |
| `PR_SUBMITTED` | 🟦 | 已提 PR（PR 提出成功，待审核） |
| `PR_REVIEWING` | 🔶 | 审核中（派发器 spawn 了 pr-reviewer / codex） |
| `PR_REJECTED` | 🔴 | 审核驳回（changes_requested，待重派执行器重做） |
| `PR_APPROVED` | 🟢 | 审核通过（**DAG 完成态**，父任务方可派发） |
| `BLOCKED` | ⛔ | 硬错误终态（worktree 创建失败 / 预算耗尽 / git 认证或冲突 / 驳回超上限），需人工介入 |

> 看板（scripts/todo.ts）默认打印 emoji + 图例，`--watch` 可活体刷新；`--reset <id|前缀|状态>` 可把任务翻回 `TODO`。

### 状态转移表
| 当前状态 | 触发事件 | 目标状态 | 执行方 |
|----------|----------|----------|--------|
| `TODO` | 派发且依赖全 `PR_APPROVED` | `ASSIGNED` | 派发器 |
| `ASSIGNED`→`SELF_TESTED`/`PR_REVIEWING` | owner 进程已死且无硬错 | `ASSIGNED`（重派） | 派发器 |
| `ASSIGNED` | worker 进入 develop | `DEVELOPING` | dev-worker |
| `DEVELOPING` | 自测通过、进提 PR 前 | `SELF_TESTED` | dev-worker |
| `DEV_ERROR` | soft 失败累计 < 3 | `DEV_ERROR`→`ASSIGNED`（重派） | 派发器 |
| `DEV_ERROR` | soft 失败累计 ≥ 3 或硬错 | `BLOCKED` | dev-worker / 派发器 |
| `SELF_TESTED` | PR 提出成功 | `PR_SUBMITTED` | dev-worker |
| `SELF_TESTED` | PR 提出软失败 | `DEV_ERROR` | dev-worker |
| `PR_SUBMITTED` | 派发审核 | `PR_REVIEWING`(`reviewAttempts+1`) | 派发器 |
| `PR_REVIEWING` | codex 结论 approved | `PR_APPROVED` | pr-reviewer |
| `PR_REVIEWING` | codex 结论 changes_requested | `PR_REJECTED` | pr-reviewer |
| `PR_REVIEWING` | 审核崩溃/解析失败 | `PR_SUBMITTED`（待重试） | pr-reviewer |
| `PR_REJECTED` | 驳回 < 5 轮 | `ASSIGNED`(带 `reviewStatus=changes_requested`) | 派发器 |
| `PR_REJECTED` | 驳回 ≥ 5 轮 | `BLOCKED` | 派发器（预审） |
| `PR_APPROVED` | 全部需求达此态 | （流水线可 `ci`） | — |
| 任意 | 硬错误 | `BLOCKED` | 执行方 |

### Git 边界（审查与归并的归属，见 [adr/007](adr/007-git-ownership-pr-based.md) / [adr/008](adr/008-pr-reviewer-loop.md)）
- **开发**：dev-worker 只在 `feature/<taskId>` 上提交并 `push`，**不持 main 写权限**；PR 提出成功 = `PR_SUBMITTED`。
- **审查**：pr-reviewer（codex）基于 PR diff 产出结论，**不写主分支**，只写本地镜像 `.ai/pr-reviews/` 与可选 Gitee 评论；结论 `PR_APPROVED`/`PR_REJECTED` 仅改状态。
- **归并**：main 写权限收敛到 `ReviewerAgent.mergePr`；**默认不自动归并**，需显式 `pr-review --merge` 或用户在平台侧合并，避免「审核 + 归并」两项权力集中于同一角色。

## 2.5 并发执行与断点恢复
*   **一个 CLI 实例 = 一批需求**：每次带需求的 `create` / `init` 都会创建一条独立流水线（`<project>/.ai/pipelines/<pipelineId>.json`），处理一个需求列表。`pipelineId` 的意义在于区分**并发运行的多个 CLI 实例**——同一项目上多个 CLI 各自处理不同的需求批次，互不覆盖（`.ai` 目录本身对应当前项目，无需 id 区分项目；单条活跃流水线时 id 也无用武之地）。
*   **断点恢复（派发后停下，手工推进）**：`dev` 派发器**只派发、做完即退出**，不会在本进程内跑完开发/审查/构建循环（否则 CI 会在 dev-worker 还没写完时就开始）。续跑方式：再次运行 `dev`（派发器统计存活 worker，按 plan 顺序给空闲名额补派任务）、运行 `ci` 触发构建集成。作用于**最近更新的活跃流水线**（`PR_APPROVED`(完成)/`BLOCKED`(硬错误待人工) 为终态不参与续跑判定，`status` 以 `*` 标记续跑目标）。soft 失败（`DEV_ERROR`/owner 已死且无硬错误）会被 `dev` **自动重派**，无需先 `--reset`；仅 `BLOCKED`（硬错误：worktree 创建失败/预算耗尽/PR 环境或鉴权错误/驳回超上限）需 `npm run todo -- <项目> --reset <sel>` 人工处理后再派。
*   **并发初始化保护**：多个 CLI 同时对同一新项目执行 init 时，通过 `.ai/.init.lock`（mkdir 原子锁，带超时与陈旧锁回收）互斥；后到者等待完成后发现项目已初始化则跳过，避免 RAG 索引互相覆盖。
*   **Git 分支管理策略（目标项目）**：dev-worker 对每个任务在目标仓库的 `feature/<taskId>` 分支上隔离开发（如 `M0-1` → `feature/M0-1`）；无依赖需求**并发、各占独立 git worktree**（文件系统级隔离，互不踩踏），仅用户在平台上审查合并的代码才进 `main`。**worktree 目录是确定性的**：固定为 `<project>/.ai/wt/<taskId>`，不再用 `/tmp` 随机后缀——重跑必然命中同一目录，彻底解决「同一任务出现多个目录、分不清哪个在用」；该目录已写入 `.gitignore` 不会被主仓库误提交。分支创建是幂等的：worktree 已登记且 `feature/<taskId>` 分支正确时直接复用（保住上轮 WIP 与进展），只有残留/损坏才清理重建（细节与故障复盘见 `docs/adr/006-feature-branch-idempotent-resume.md`）。注意两点：(1) `FAILED` / 被中断 / 已完成任务的 `feature/*` 分支与 `.ai/wt/<taskId>` 工作树会**残留、不自动清理**（dev-worker 跑完不删目录，便于下轮续做），长期可能累积孤儿分支，可人工 `git branch | grep feature/ | xargs -r git branch -D` 清理；(2) 派发器按「可派发判定」重派，soft 失败的 `FAILED`/`IN_PROGRESS`（owner 已死）**会被自动重派**，无需先 `--reset`；仅 `BLOCKED` 需人工 `npm run todo -- <项目> --reset <sel>` 处理。
*   **Git 职责边界（用户 vs Agent，见 [adr/007](adr/007-git-ownership-pr-based.md)）**：
    *   **用户前置职责（收缩到最小）**：在目标仓库 `git init/clone` + 配置 `origin` remote + 在 `main` 上做首次提交并 `push -u origin main`。**运行期用户不做任何手工 git 操作**——但 PR 的**审查与合并**由用户在 git 平台（Gitee/GitHub）手工完成（当前模型不自动调用 `ReviewerAgent` 归并）。
    *   **dev-worker / DeveloperAgent（仅自有分支 + 提 PR）**：开发前 `git fetch` + `gitSyncMain` 从 `origin/main` 同步基线 → 建/复用 `feature/<taskId>` → 实现/自测/提交 → **仅 `git push origin feature/<taskId>`**，**不持有 main 写权限**；开发成功后再由 PR provider 向 `origin` 提出 PR。**`PR_SUBMITTED` 以 PR 提出成功为准**（提出失败按环境/鉴权错误标 `BLOCKED`，或按网络/超时标 `DEV_ERROR`，连续 3 次软件失败升级 `BLOCKED`）。
    *   **归并角色收敛到「审核通过后的 mergePr」**：`ReviewerAgent.mergePr` 持有 main 写权限，与开发/审查角色严格分离；**默认不自动归并**——`pr-review` 审核通过仅标 `PR_APPROVED`，归并需显式 `pr-review --merge` 或用户在平台侧（Gitee/GitHub）手工合并（见 [adr/008](adr/008-pr-reviewer-loop.md)）。
    *   **前置校验**：进入 `create`/`init`/`dev`/`ci` 前由 `ensureGitRepo()` 校验"是 git 仓库 + 有 origin remote + 有 main"，不满足则给出清晰引导。**远程在新模型下为必需**（PR 审核依赖远端 diff）。
    *   **`--local` 选项（远程可选）**：传 `--local` 时前置校验只要求"本地 git 仓库 + 本地 main"，不要求 origin；dev-worker 仅本地提交于 `feature/<taskId>`、**不 fetch/push 远程、也不提 PR**（视为完成、`PR_APPROVED`，`prUrl` 留空，且跳过 PR 审核），便于无远程/离线环境先跑通开发。默认（无 `--local`）要求 `origin` 且向远程推送自有分支并提 PR。无论何种模式，**DeveloperAgent 都不持有 main 写权限**——归并始终由 `ReviewerAgent.mergePr` 或用户在平台侧执行（见 [adr/007](adr/007-git-ownership-pr-based.md) / [adr/008](adr/008-pr-reviewer-loop.md)）。
---
## 3. 流程图
```mermaid
graph TD
    Start((开始: 用户故事 / 新项目接入)) --> InitDone{已初始化?}
    InitDone -->|否| Phase0
    InitDone -->|是| Phase1
    
    subgraph Phase0 [阶段零: 项目初始化]
        I0[InitializerAgent: 结构校准]
        I1[InitializerAgent: 上下文感知摄取]
        I2[InitializerAgent: 综合上下文]
        I3[InitializerAgent: 自我验证]
        I0 --> I1 --> I2 --> I3
        I3 -->|相关性未达标| I1
    end
    
    Phase0 --> Phase1
    subgraph Phase1 [阶段一: 规划与评估]
        P1[PlannerAgent: 检索RAG & 验证]
        P2[PlannerAgent: 任务拆解 & 依赖分析]
        P3[PlannerAgent: 成本/工时预估]
        P1 --> P2 --> P3
    end
    
    Phase1 --> TaskList{任务列表}
    TaskList --> Phase2
    subgraph Phase2 [阶段二: 派发 + 并行开发 + 提PR + PR审核]
        Dispatch[派发器 dev: 统计存活 worker<br/>按 plan 顺序派 taskId]
        Dispatch -->|spawn| W1[dev-worker 1: .ai/wt/<id>]
        Dispatch -->|spawn| W2[dev-worker 2: .ai/wt/<id>]
        W1 --> Dev1[Developer: 写码/自测/提PR]
        W2 --> Dev2[Developer: 写码/自测/提PR]
        Dev1 -->|PR_SUBMITTED=PR已提| PR1[(PR on Gitee/GitHub)]
        Dev2 -->|PR_SUBMITTED=PR已提| PR2[(PR on Gitee/GitHub)]
        PR1 -->|派发 pr-review| Rev[PrReviewerAgent: codex 审核]
        PR2 -->|派发 pr-review| Rev
        Rev -->|approved| Appr((PR_APPROVED))
        Rev -.->|changes_requested 重派| W1
        Rev -.->|changes_requested 重派| W2
        Dispatch -.->|长驻观察| Sup[巡检员 supervise: 飞书推送]
        note right of PR1: 审核由 codex 独立完成<br/>归并默认平台侧/--merge
    end
    
    PR1 --> Phase3
    PR2 --> Phase3
    subgraph Phase3 [阶段三: 构建与验收]
        CI[CIOperatorAgent: 构建Docker]
        CI --> Test[集成 & 回归测试]
        Test --> Success{测试通过?}
    end
    Success -->|是| Update[增量更新RAG知识库]
    Success -->|否| BugFix[生成Bug修复任务]
    
    Update --> End((结束: 输出URL/镜像))
    BugFix --> Phase2
```
---
## 4. 时序图
```mermaid
sequenceDiagram
    participant User as 用户
    participant Dispatch as 派发器 dev
    participant Init as InitializerAgent
    participant RAG as RAG 知识库
    participant Planner as PlannerAgent
    participant Worker as dev-worker (Developer Agent)
    participant Reviewer as PrReviewerAgent (codex)
    participant Platform as Git 平台 (Gitee/GitHub)
    participant Sup as 巡检员 supervise
    participant CI as CIOperatorAgent
    
    Note over User,Init: [新项目接入] 阶段零: 项目初始化
    User->>Init: 提供项目路径
    Init->>Init: 结构校准 (Skill标准 vs 实际)
    loop 按优先级遍历文件
        Init->>Init: Skill 驱动摘要 & 切片嵌入
    end
    Init->>RAG: 写入向量库 (携带 Skill 上下文)
    Init->>RAG: 自我验证检索 (相关性 > 0.8?)
    
    User->>Planner: 输入用户故事
    Planner->>RAG: 检索项目现状
    RAG-->>Planner: 返回摘要
    Planner-->>User: 返回任务列表 (含DAG)
    
    User->>Dispatch: 运行 dev（派发）
    loop 按 plan 顺序补派空闲名额
        Dispatch->>Worker: spawn dev-worker --task <id>
        Worker->>Worker: 在 .ai/wt/<id> 编码 & 自测
        Worker->>Platform: 提出 PR
        Platform-->>Worker: PR 地址 → 标 PR_SUBMITTED
        Dispatch->>Reviewer: PR_SUBMITTED 触发派发 pr-review
        Reviewer->>Platform: 取 PR diff（可选回写评论）
        Reviewer-->>Dispatch: 标 PR_APPROVED / PR_REJECTED
        Reviewer->>Reviewer: 写 .ai/pr-reviews/<id>-r<N>.md
    end
    Dispatch-->>User: 派发清单（派完即退出）
    Sup->>Sup: 长驻 diff 快照，飞书推送事件
    User->>Platform: 可选在平台侧合并 PR（或 pr-review --merge）
    User->>CI: 运行 ci（全部 PR_APPROVED 后）
    CI->>CI: Build & Test
    
    alt 测试失败
        CI-->>CLI: 报告错误
        CLI->>CLI: 生成 Bug 任务
        Note right of CLI: 插入任务列表头部
    else 测试成功
        CI-->>CLI: 返回 URL/镜像
        CLI->>RAG: 增量更新知识库
        CLI-->>User: 交付完成
    end
```
