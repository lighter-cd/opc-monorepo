# ADR-006: 目标项目 feature 分支的 idempotent resume 策略

| 元信息 | 值 |
| :--- | :--- |
| 编号 | ADR-006 |
| 日期 | 2026-09-25 |
| 状态 | 已接受（已实现） |
| 相关 | ADR-002（固定工作流优先）、`docs/02-WORKFLOW.md` §2.5 并发执行与断点恢复 |

## 背景

`DeveloperAgent` 在 dev 循环中为每个任务在**目标项目**仓库创建一条
`feature/<taskId>` 分支做隔离开发（详见 `docs/02-WORKFLOW.md` 阶段二）。
实践中发现一个会**整批拖垮 dev 循环**的故障：

- 重跑 `dev`（崩溃后续跑 / 断点恢复 / 上一轮失败重来）时，目标仓库里常残留上一次
  运行留下的同名 `feature/<taskId>` 分支——这些分支从未合并（任务要么失败、要么被中断）。
- 旧逻辑用 `git checkout -b feature/<taskId>` 建分支；分支已存在则命令失败，代码只
  `warn` 并 `errors.push`，**没有切到已存在的分支**。
- 于是开发实际落在错误的当前分支（通常是 `main`）上，无法推进，最终撞到 30 轮上限，
  任务被 `orchestrator` 标为 `FAILED`，其 `errorLog` 形如：

  ```
  fatal: a branch named 'feature/M0-2' already exists
  Reached maximum number of turns (30)
  ```

- 真实案例：`match-me` 项目的 M0-1~M0-8 八条地基任务**全部**卡在此故障，dev 循环无法推进，
  下游 M1+ 因依赖未满足而永久 `TODO`（死锁）。

## 现状分支管理策略（梳理为事实来源）

代码中实际行为（之前**未在文档中成形**，本次一并补齐）：

- **命名**：`feature/<taskId>`（如 `M0-1` → `feature/M0-1`）。
- **生命周期**：dev 派发任务时创建 → `DeveloperAgent` 开发并提交 → `ReviewerAgent`
  通过则合并进 `main`；**失败 / `FAILED` / 被中断则分支残留、无人清理**。
- **并行隔离（演进）**：每个需求一条独立分支；**且**（自 worktree 隔离补丁起）每个任务在独立的
  `git worktree` 中开发，**文件系统层面真正隔离**——见下文「并行安全：git worktree 隔离」一节。
  只有审查通过的代码才进 `main`（与 `docs/agent_struct.md` §3 的 Feature Branch 隔离策略一致）。
- **残留分支**：`FAILED` 或中断的任务其 `feature/*` 分支留在仓库，长期可能累积孤儿分支。
- **断点恢复**：`dev` 重跑作用于「最近更新的活跃流水线」，但 `nextBatch` 只认领 `TODO`
  任务（`src/core/dag-parser.ts`），因此 `FAILED` / `IN_PROGRESS` 任务**不会被自动重派**，
  需人工把任务翻回 `TODO` 才能重跑（见 `scripts/todo.ts --reset`）。

## 备选方案

- **方案 A：resume 时先删后建**。重跑前 `git branch -D feature/<taskId>` 强制清场再新建。
  简单，但会**丢弃上次未合并的中间进度**，且若分支含用户想保留的内容则危险。
- **方案 B：幂等复用（最终选择）**。`git checkout -b` 因 `already exists` 失败时，改执行
  `git checkout feature/<taskId>` 切到已有分支继续。保留未合并进度，resume 自然续跑。
- **方案 C：暴力清场**。`dev` 派发前统一 `git branch -D feature/*`。等价于方案 A 的危险版，
  且会误删其他 CLI 实例正在用的分支。

## 最终选择

**方案 B（已实现，`src/agents/developer.agent.ts`）**：

```ts
if (status.branch !== branch) {
  let br = gitCreateBranch(projectPath, branch);
  if (!br.ok && /already exists/i.test(br.error ?? "")) {
    br = gitCheckout(projectPath, branch);   // 复用已有分支，resume 幂等
  }
  if (!br.ok) { /* 真正的非预期错误才记录 */ }
}
```

理由：

1. **resume 应保留未合并的中间进度**——这与「断点恢复」的语义一致，不该因重启而丢失。
2. **不破坏用户可能想保留的内容**（方案 A/C 会）。
3. 与「每需求一条 feature 分支」的高层策略完全一致，只是把分支创建做成幂等操作。

## 并行安全：git worktree 隔离（补充）

ADR-006 解决了「单条任务续跑」的幂等，但**未解决多任务并发**的本质冲突：旧实现里所有并发
`DeveloperAgent` 共用**同一个 git 工作树**（`projectPath`），各自执行 `git checkout feature/<id>`
并往同一目录写文件。git 分支是「整个工作树」的属性，于是 N 个 agent 互相 `git checkout` 抢同一工作树、
`git add -A` 互相打包对方的文件、文件互相覆盖，最终多数 agent 在错乱的树上撞 30 轮上限集体 `FAILED`
（症状 `Reached maximum number of turns (30)`，`branch=undefined`）。`--concurrency` 无论设几，只要 >1
且共享工作树，都会必然出错——与任务数无关。

**补丁（已实现，`src/agents/developer.agent.ts` + `src/tools/git.tool.ts`）**：

- 每个任务不再在主仓库工作树里 checkout 自己的分支，而是 `git worktree add <临时目录> -b feature/<id> <基线>`
  开一个**独立 linked worktree**：分支 ref 落在主仓库 `.git`（归并时 `ReviewerAgent` 仍按分支名 merge），
  但文件写入落在各自独立的 `<临时目录>`，互不可见。
- 基线优先级：`origin/<主分支>`（默认 master，master/main 均可）→ 本地主分支；`--local` 仅本地。
- **幂等 resume**：分支已存在时去掉 `-b` 复用（`git worktree add -f feature/<id>`），与 ADR-006 一致；
  worktree 目录残留时清理后重试；主仓库主工作树先 `git checkout -f <主分支>` 释放被旧运行残留占用的分支。
- **收尾**：开发提交后 `git worktree remove`（保留分支 ref）+ `git worktree prune`，不残留工作目录。
- **上下文不丢**：只读上下文（项目 config / RAG / project context）仍从主仓库 `projectPath` 读取——
  RAG 向量库是生成物通常不入库，放在 worktree 里会丢；故只隔离「代码写入 + git 操作」，检索仍走主仓库。

**后果**：`--concurrency N`（N>1）现在**真能安全并行**加速，不再集体 FAILED；`scripts/todo.ts` 的
`--reset` / `--errors` 与 `nextBatch` 的 `TODO` 认领行为不变。代价：每个任务多一次 worktree 创建/清理开销
（秒级），以及临时目录落在系统 `tmpdir`（`git worktree` 注册在主仓库 `.git`，不影响仓库清洁度）。

## 后果

**正面**：

- 重跑 `dev` / `ci` 不再因残留 `feature/*` 分支而批量 `FAILED`；同一条任务可反复续跑、自然累积进度。
- 与 `docs/02-WORKFLOW.md` §2.5 的「断点恢复」语义对齐。

**代价 / 权衡**：

- 残留的 `feature/*` 分支仍**不会自动清理**（仅审查通过并合并的才进 `main`）。长期运行可能累积
  孤儿分支。缓解（非必须）：人工 `git branch | grep feature/ | xargs -r git branch -D`，
  或日后提供 `dev --clean` 选项。
- `FAILED` / `IN_PROGRESS` 任务**仍不会自动重派**——这是 `nextBatch` 的既定行为，不是本 ADR 范围。
  恢复受阻任务需两步：(1) 删除/保留残留分支（方案 B 已让"保留"安全）；(2) 用
  `npm run todo -- <project> --reset <sel>` 把任务翻回 `TODO` 后重跑 `dev`。
- 本次同时配套：
  - `scripts/todo.ts` 新增 `--errors`（打印 `FAILED` / `changes_requested` 任务的 `errorLog` 失败原因）；
  - `scripts/todo.ts` 新增 `--reset <sel>`（将匹配任务翻回 `TODO` 并清空 `errorLog`/`reviewStatus`/`branch`，
    `<sel>` 支持任务 id、id 前缀如 `M0-`、或状态关键字 `FAILED`）。

## 演进（2026-09-26）

本 ADR 写于「编排器进程内 dev 循环」时代；随后 `dev` 改为**三角色模型**，以下事实已变化，特此补记：

- **worktree 位置从 `/tmp/opc-wt-<随机>` 改为确定性 `<project>/.ai/wt/<taskId>`**（`src/core/worktree.ts`）。
  原因：随机目录导致「同一任务出现多个目录、分不清哪个在用、出错后从零重做」；确定性目录使重跑必然命中同一目录，
  且 `.ai/wt/` 已写入项目 `.gitignore` 不会被主仓库误提交。分支 ref 仍落在主仓库 `.git`，归并逻辑不变。
- **dev 循环被拆为派发器 `dev` + 执行进程 `dev-worker` + 巡检员 `supervise`**：`dev` 统计存活 worker、按 plan 顺序
  给空闲名额派 taskId 并 spawn `dev-worker`，**派完即退出**；`dev-worker` 一个进程只做一个任务，在 `.ai/wt/<taskId>`
  内开发、自测、提出 PR，**PR 提出成功才标 `DONE`**；`supervise` 长驻、只汇报不动手。
- **会话续接**：`dev-worker` 复用同一 worktree（cwd 不变）并带上轮 `sessionId`，Claude 会话按 cwd 归档，从而续接原会话；
  `sessionId`/`workDir` 在重派时不被清除，否则每轮从零开始。
- **审查/归并不再由 Agent 自动触发**：`DONE` 仅表示 PR 已提出；PR 的审查与合并改由用户在 git 平台手工完成。
  硬错误（worktree 创建失败 / 预算耗尽 / PR 环境或鉴权错误）标 `BLOCKED` 待人工，软错误（轮数耗尽 / 网络超时）
  标 `FAILED` 可由 `dev` 自动重派。

> 分支命名 `feature/<taskId>`、幂等复用、并行 worktree 隔离等**核心结论不变**，仅位置与执行形态演进。
