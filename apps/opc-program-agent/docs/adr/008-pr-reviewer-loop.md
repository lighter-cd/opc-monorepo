# ADR-008：PR 审核角色（codex 驱动）与「开发→提PR→审核→(驳回重做)→再审核」循环

- 状态：已采纳（accepted）
- 日期：2026-09-26
- 决策人：机哥（用户）+ opc-agent
- 关联：adr/007-git-ownership-pr-based.md（Git 职责边界）、docs/02-WORKFLOW.md §2.4（状态机）

## 背景与问题

原流程只有「派发器 dev / 执行器 dev-worker / 巡检员 supervise」三角色，PR 的审查与合并
完全交给用户在 Gitee/GitHub 平台手工完成。随着任务状态机从 5 态扩展为 10 态（新增
`PR_SUBMITTED / PR_REVIEWING / PR_REJECTED / PR_APPROVED`），需要一个**自动审核角色**来关闭
「提 PR → 通过/驳回」这一段，否则：

- `DAG` 的完成判据（`isTaskComplete`）现要求 `PR_APPROVED`，非 local 任务若无人审核将永远卡在
  `PR_SUBMITTED`，父任务永不派发、流水线无法收敛；
- 驳回的任务需要被再次派发 dev-worker 重做，形成开发↔审核循环，且需限制驳回轮次以防死循环。

同时要避免「开发与审核用同一种工具、思路同质化」：开发用 claude（DeepSeek /anthropic 路径），
审核改用 **codex**（同一 DeepSeek 凭据、但走 Responses API `https://api.deepseek.com`，
`OPENAI_API_KEY ← DEEPSEEK_API_KEY`、`OPENAI_BASE_URL ← OPC_CODEX_BASE_URL || https://api.deepseek.com`）。

## 决策

### 1. 新增第四角色 `PrReviewerAgent`（命令 `pr-review`，codex 驱动）
- 由派发器在检测到 `PR_SUBMITTED` 时 spawn（独立进程，跑完自退），状态置 `PR_REVIEWING`、
  `reviewAttempts + 1`。
- 流程：取 PR diff（`PrReviewProvider.getPrDiff`，远端失败回退本地 `gitDiff` 主分支..feature 分支）
  → 读上一轮本地报告（重做轮权威输入）→ spawn `codex exec`（只读沙箱、stdin 传 prompt、
  `-o` 取结论）→ 解析 JSON `{decision, summary, issues[]}` → 写本地镜像
  `.ai/pr-reviews/<id>-r<N>.md` → 可选 `postPrComment` 回写 Gitee → 回写状态：
  - `approved` → `PR_APPROVED`（DAG 完成态）
  - `changes_requested` → `PR_REJECTED`（派发器再次派发 dev-worker 重做，重做轮读本地报告修复）
  - 崩溃/解析失败 → 回退 `PR_SUBMITTED`（下一轮可重试；反复失败最终由 `REVIEW_MAX_ATTEMPTS`(5) 升 `BLOCKED`）

### 2. 审核意见落地策略：本地镜像 + 可选回写 Gitee
- 权威结论与问题清单落盘到目标项目 `.ai/pr-reviews/`（已写入 `.gitignore`，不污染功能分支），
  既是下一轮重做轮的输入，也是人工复核依据。
- `--post` 时把报告作为 PR 评论回写 Gitee（`PrReviewProvider.postPrComment`），便于人在平台侧看到
  机器审核意见。默认不回写（减少平台噪音）。

### 3. 归并（写 main）默认不自动触发
- `PR_APPROVED` 只代表「审核通过」，**不等于「已合并」**。归并权限收敛到 `ReviewerAgent.mergePr`
  （持有 main 写权限，与开发/审核严格分离）。
- 默认不自动归并；需显式 `pr-review --merge` 或用户在平台侧手工合并。避免单一角色同时持有
  「判定 + 写主分支」两项权力（与 adr/007 一致）。

### 4. 驳回轮次上限
- `PR_REJECTED` 且 `reviewAttempts ≥ REVIEW_MAX_ATTEMPTS`(5) → 派发器预审直接标 `BLOCKED` 交人工
  （注意：原 `isDispatchableDev` 已把超上限任务排除出派发候选，故必须在派发主循环外的预审中提升，
  否则会静默死锁）。

## 讨论项（留作后续评审，尚未定论）

1. **一个 plan.md 任务列表是否只对应一次 PR？还是每次 PR 有建议规模？**
   - 当前实现：**一个需求 = 一个开发单元 = 一条 `feature/<id>` 分支 = 一次 PR**（见 docs/05-PHASES.md
     「一个需求 = 一个开发单元」）。
   - 待讨论：是否对单次 PR 给出建议规模上限（如跨 ≤1 模块、≤3 目录、可独立验证），过大 PR 强制拆分，
     以控制审核成本与驳回修复半径。此项记入本文档，待机哥在评审 plan.md 时拍板。

2. **codex 与 claude 的「独立」边界**：当前仅借不同 API base（/anthropic vs Responses）与不同 CLI
   实现工具链隔离。若后续发现两者底层模型相同仍可能同质化，可考虑在不同模型上跑审核。

3. **审核是否需读仓库上下文**：pr-review 以 `-C <project>` 启动、只读沙箱，codex 可主动读源文件核实
   问题（实测会用到），diff 仅作主线输入。若担心越权读，可去掉 `-C` 仅喂 diff。

## 修订：审核依据与判定规则（2026-09-26）

- 背景：审核 prompt 此前只注入「任务描述 + project.json JSON + project_context + diff」，与开发侧
  输入**不对称**——开发者拿到了 `technicalSpec`，审核者没有；硬约束文档只传了 `constraintsPath`
  路径没传正文；需求原文（`documents/` 下 `[id]` 需求块）完全缺失。审核者无法核对「需求符合度」，
  只能就 diff 论 diff。

### 1. 审核依据文档（按优先级注入 prompt）

| 优先级 | 依据 | 来源 | 说明 |
|---|---|---|---|
| ① | 硬性约束文档正文 | `.ai/project.json` 的 `constraintsPath` | 违反即驳回 |
| ② | 需求原文 | `documents/` 下与任务 id 匹配的 `[id]` 需求块（`parseRequirementBlocks` 定位，排除 `adr/`） | 需求符合度判据 |
| ③ | 技术规格 | `Task.technicalSpec`（planner 产出） | 实现正确性判据 |
| ④ | 项目约定 + 架构叙事 | `project.json` 摘要 + `project_context.md`（原有） | 一般约定 |
| ⑤ | diff + 上一轮审核报告 | 原有 | 审查主线 |

- 每节截断预算：约束/需求各 8k 字符、规格 4k；diff 维持 120k 上限。
- 所有依据均从 `.ai/` 与 `documents/` 现状**派生**，不新增 CLI 参数、不做问答配置（与 ADR-005 一致）。

### 2. 提示词分层

`buildPrReviewPrompt` 由平铺改为五层：角色与权力边界 → 审核依据（声明冲突裁决规则：
**约束文档 > 需求原文 > 技术规格 > 一般约定**）→ 审查范围（diff 主线 + 只读沙箱主动读源码核实，
讨论项 3 维持原结论）→ 判定硬规则 → 输出协议。

### 3. 判定规则（代码级确定性，不依赖模型自觉）

1. **decision/issues 耦合校验**：解析结果为 `approved` 但 issues 含 `severity=error` → 代码强制
   降级为 `changes_requested`，防止模型自相矛盾；
2. **issues 可执行性校验**：缺 `file` 的 error 级意见降为 warning（issues 直接喂
   `buildFixPrompt`，不可执行的意见会浪费一轮重做）；
3. **空 diff 不放行**：diff 为空时强制 `changes_requested` 并附 error 条目（原实现仅 warn，
   可能产出无意义 approved）；
4. **输出协议新增 `requirementChecklist`**：`[{criterion, pass, note}]`，强制把需求/规格中的
   验收点逐项核对；未通过项并入 `reviewComments`，供重做轮定向修复；
5. **报告可审计**：`.ai/pr-reviews/<id>-r<N>.md` 新增「审核依据」段，记录本次注入的文档与
   截断情况，人工复核可追溯判定来源。

## 影响

- 新增：`src/agents/pr-reviewer.agent.ts`、`src/prompts/pr-reviewer.prompts.ts`；`src/tools/pr.ts`
  新增 `PrReviewProvider`/`createPrReviewProvider`/`parsePrNumber`；`src/core/worktree.ts` 新增
  `prReviewsDir`/`ensurePrReviewsGitignore`/`readLatestPrReview`；`cli.ts` 新增 `pr-review` 命令
  （`--task` 必填、`--post`、`--merge`）。
- 修改：状态机扩为 10 态（`src/core/state-manager.ts`）；派发器 `dispatcher.ts` 增加审核派发分支与
  `BLOCKED` 预审；执行器 `worker.ts` 状态流转；看板 `scripts/todo.ts` 改用 emoji + 图例。
- 修订（2026-09-26）：`pr-reviewer.agent.ts` 增加审核依据收集（约束正文/需求原文/technicalSpec）
  与判定规则代码级校验；`pr-reviewer.prompts.ts` 改为分层结构并扩展输出协议（requirementChecklist）。
