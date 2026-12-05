# ADR-007: 目标项目 Git 职责边界 —— 用户预置远程仓库，Agent 仅管自有分支 + 独立角色 PR 归并

| 元信息 | 值 |
| :--- | :--- |
| 编号 | ADR-007 |
| 日期 | 2026-09-25 |
| 状态 | 已接受（已实现） |
| 相关 | ADR-006（feature 分支 idempotent resume）、`docs/02-WORKFLOW.md` §2.5 |

## 背景

此前的实现里，流水线运行期的 git 操作全部由 agent 在本地完成，且存在两个职责混淆：

1. **未明确用户与 Agent 的 git 边界**：文档只说"每需求一条 feature 分支"，没有说明用户在运行前该准备什么、运行中是否还需手工 git 操作。实践中用户既可能被要求手工 commit，也可能完全不碰 git，边界模糊。
2. **归并由 Orchestrator 直接写主分支**：`orchestrator.ts` 在审查通过时直接 `gitCheckout <主分支>` + `gitMergeBase` 把 `feature/<id>` 合进主分支（见 ADR-006 引用的旧逻辑；主分支默认 `master`，`master`/`main` 均可），既没有 PR 概念，也意味着编排器持有主分支写权限，与"DeveloperAgent 低调开发"的隔离初衷不一致。
3. **`gitPush` 已定义却从未调用**：远程完全没被使用，用户在远程看不到进度。

用户明确确认的目标模型：

> Agent 应该只在自己指定的分支上进行获取、修改、提交、推送；**不具备主分支的直接写入权限**；需要向主分支提交 PR，由**另外的 agent 角色**做审核和归并。
> Agent 根据自己分配到的预定分支名，**从主分支克隆，创建自己的分支**。

## 备选方案

- **方案 A：维持"本地 + orchestrator 直合主分支"**。最简单，但与用户确认的职责分离相悖，且远程不可用、用户在远程无可见性。
- **方案 B：PR 化职责分离（最终选择）**。用户前置准备好远程仓库与主分支（默认 `master`，`master`/`main` 均可）；DeveloperAgent 仅在其 `feature/<id>` 分支上 fetch/改/提交/push；审查通过后的归并交由独立的 ReviewerAgent 角色执行（merge 进主分支并 push origin/`<主分支>`）；Orchestrator 只编排、不直写主分支。
- **方案 C：引入平台 PR API（gh / gitlab）**。最"正统"，但需平台凭证与 CLI 依赖，超出本次范围；可作为后续增强。

## 最终选择

**方案 B（已实现）**，具体约定：

1. **用户前置职责（收缩到最小）**：在目标仓库 `git init/clone` + 配置 `origin` remote + 在主分支（默认 `master`，`master`/`main` 均可）上做首次提交并 `push -u origin <主分支>`。运行期用户**不**做手工 git 操作。
2. **DeveloperAgent**：开发前 `git fetch` + `gitSyncMain`（从 `origin/<主分支>` 同步基线，主分支默认 `master`、`master`/`main` 均可）→ 建/复用 `feature/<id>`（沿用 ADR-006 幂等）→ 实现/自测/提交 → **仅 `git push origin feature/<id>`**，绝不写主分支，向主分支提 PR。
3. **ReviewerAgent（独立角色）**：`review()` 做 diff 审查（只读）；`mergePr()` 在审查通过后拉取、checkout 主分支（默认 `master`、`master`/`main` 均可）、`gitMergeBase` 将 `feature/<id>` 合进主分支、`git push origin <主分支>`。即"另外的 agent 角色做审核和归并"，持有主分支写权限，与 DeveloperAgent 严格分离。
4. **Orchestrator**：`processTask` 审查通过时**委托 `reviewer.mergePr()`**，不再直接 `gitMergeBase` 写主分支；仅做编排协调。
5. **前置校验 `ensureGitRepo(cwd)`**（新增于 `src/tools/git.tool.ts`）：进入 `create`/`init`/`dev`/`ci` 前校验"是 git 仓库 + 有 origin remote + 有主分支（`master`/`main` 均可）"，否则给出清晰引导（提示用户 `git remote add origin` / 首次提交；默认引导创建 `master`）。**远程在新模型下为必需**。
6. **主分支命名**：`master` 与 `main` 均合法，**默认 `master`**。代码侧由 `DEFAULT_BRANCH = "master"` 与 `resolveMainBranch(cwd)`（优先 `master`、其次 `main`、都不存在回退 `master`）在运行时自动解析，无需用户/配置指定；历史 `main` 仓库与默认 `master` 仓库同一套管线都能跑（见 `src/tools/git.tool.ts`）。

> "PR"在本仓库未接入平台 API 时，以「push 自有分支 + 独立 reviewer 角色归并并 push 主分支（默认 master）」实现职责分离；接 `gh pr create` 视为方案 C 的后续增强，不改本 ADR 核心。

## 后果

**正面**：

- 职责边界清晰：用户只在运行前准备远程仓库，运行期零手工 git；agent 的所有 git 写操作可追溯、可分离。
- 主分支（默认 `master`）写权限收敛到单一独立角色（ReviewerAgent），符合最小权限与"另外的角色审核归并"的诉求。
- 远程可见进度（特性分支实时推送），便于用户在远程仓库跟踪/介入。

**代价 / 权衡**：

- **远程变为必需（默认）**：现有没有 `origin` 的本地仓库（如 `match-me`）按新契约需先 `git remote add origin <url>` 并推送主分支（默认 `master`），否则 `ensureGitRepo` 在前置校验即报错——这正是"用户预置远程仓库"的强制体现。提供 `--local` 时此约束放宽：只校验本地 git 仓库 + 本地主分支（`master`/`main` 均可），agent 本地提交于 `feature/<id>`、由 ReviewerAgent 本地归并主分支，**不 fetch/push 远程**；远程可见性随之关闭。
- **归并冲突**：`mergePr` 走 fast-forward / merge commit，冲突时返回失败并判 `changes_requested`，由上层退回，不强行合并。
- **未接入平台 PR**：无 `gh`/`gitlab` 时"PR"是约定级（分支推送 + reviewer 归并），没有平台侧的 PR 评审 UI；如需真实 PR 对象，后续接方案 C。
- 改动触及 dev/review 核心路径；对进行中的流水线重跑会受影响，建议先在临时副本验证，再对真实项目用 `scripts/todo.ts --reset` 恢复（见 ADR-006）。

## 账号与凭证建议（"Agent 没有主分支写权限"如何真正落地）

"DeveloperAgent 不持有主分支写权限"是**分层**保障，独立 git 账号只是其中一层且最重。按性价比排序：

1. **服务端分支保护（首选，零额外账号）**：在远程仓库（gitee / GitHub / GitLab）对主分支（默认 `master`，`master`/`main` 均可）启用分支保护，禁止**任何账号**直接 push，必须走 PR 合并。如此不论 agent 以何种身份操作，物理上无法写入主分支——约束由服务器保证，最稳，也无需第二个账号。这正是 PR 流程存在的核心意义。
2. **作用域凭证（需要 agent 有独立身份时）**：给 agent 一把仅能推送 `feature/*` 的 deploy key / token（无主分支写权），而非完整独立账号。既有 agent 身份便于审计，又不扩大权限面。
3. **独立 git 身份（轻量审计）**：若只想在提交历史里区分"人"与"agent"，设 `git config user.name/user.email` 为 bot 身份即可——这是"身份"不是"账号"，不改凭证、成本最低。
4. **代码层隔离（已实现）**：DeveloperAgent 结构上永远不碰主分支，归并只在 ReviewerAgent 发生（见上文 `mergePr`）。属纵深防御，但非硬保证（代码可被改），需配合 1 / 2。

**结论**：默认用**分支保护**兜底（最省事、最硬）；若要 agent 以独立身份提交便于审计，用**作用域凭证 / bot 身份**即可，**不必上独立 git 账号**。

## 演进（2026-09-26）

归并的**执行主体**从「流水线内的 `ReviewerAgent.mergePr()`」改为「用户在 git 平台（Gitee/GitHub）手工审查合并」——`dev` 拆为三角色模型（派发器 `dev` / 执行进程 `dev-worker` / 巡检员 `supervise`），`dev-worker` 开发成功即向远程提出 PR，**PR 提出成功才标 `DONE`**（提出失败按环境/鉴权错误标 `BLOCKED` 待人工，或按网络/超时标 `FAILED` 可重派），不再在流水线内自动 `mergePr`。本 ADR 的**核心结论不变**：DeveloperAgent 只持有自有 `feature/<id>` 分支、绝不写主分支，主分支写权限由服务端分支保护物理兜底；只是"归并"这个动作从 Agent 自动执行，收敛到用户（或平台规则）执行，更贴近"一人公司、人审稿"的工作方式。
