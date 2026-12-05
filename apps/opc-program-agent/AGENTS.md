# AGENTS.md

本文件是 opc-agent 项目的**通用工程规范**，供各类编程助手（Codex、Copilot、
CodeBuddy 等）共用。内容涵盖项目定位、常用命令、环境变量、整体架构、Skill 体系、
RAG 设计与需求 id 约定。

> CodeBuddy 用户请同时参考 `CODEBUDDY.md`——其中补充了 CodeBuddy 专属的交互约定
> （对用户的称呼）。

## 输出约定（Output language）

- **面向用户的回复一律使用简体中文。** 代码、命令、标识符等技术内容保持原样，
  但解释、总结、状态汇报等叙述性文本使用简体中文。
- 此为硬性约束，优先于其它默认行为。

## What this repo is

`opc-agent` is a "one-person company" multi-agent pipeline CLI. It wraps the
Claude Agent SDK and (by default) talks to DeepSeek as the LLM backend. A target
project is driven through a pipeline: `init → plan → dev → review → ci → done`.
It also supports a free-form prompt mode (a thin wrapper around `query()`).

There is **no build step and no test framework**. The project runs on Node 24+
native TypeScript type-stripping via `tsx`, so `.ts` files are executed
directly.

## Commands

```bash
# Run the CLI (entry: src/index.ts via src/index.ts -> citty)
npm start -- "analyze this repo"                 # free-prompt mode
# 路径 A（从零，两段式）
npm start -- create ./target-project                                  # 只出骨架 + 提示填文档
npm start -- create ./target-project "[user-register] 用户注册"        # 填完文档后：规划 + 开发闭环
# 路径 B（已有代码，合规化）
npm start -- init   ./target-project                                  # 只做合规化（终态）
npm start -- init   ./target-project "[user-register] 用户注册"        # 合规化后直达迭代
npm start -- dev    ./target-project              # resume dev/review loop
npm start -- ci     ./target-project              # resume CI
npm start -- status ./target-project
# 设计文档收敛（待定问题 -> 正文 + ADR）
npm start -- creator ./target-project            # scan：列出待定问题（只读）
npm start -- creator ./target-project plan       # 落地 .claude/skills + CLAUDE.md，调 claude plan 模式产出 .ai/plan.md
npm start -- creator ./target-project converge   # 归并已回答（- re:）+ 写 ADR
npm start -- creator ./target-project adr        # 只补写 ADR

# Type-check the whole src tree (the only gate we have; no emit)
npm run typecheck

# Live-reload during development of the agent itself
npm run dev -- "some prompt"
```

Notes:
- `npm start` == `tsx src/index.ts`; `src/index.ts` just calls `runMain(main)`
  where `main` is the citty command defined in `src/cli.ts`.
- The first positional argument decides the mode: if it is one of
  `create|init|dev|ci|status`, the pipeline path runs; otherwise the
  whole argument string is treated as a free-form prompt. Prompt text that begins
  with a pipeline command name must be quoted/rewritten.
- **Two disjoint entry paths.** `create` = greenfield (scaffold → author fills
  `documents/` → plan → dev). `init` = brownfield compliance for an *existing*
  codebase; it never follows `create`. `plan` was merged into `create` and `run`
  was removed — iteration after `init` needs no separate plan phase.
- `package.json` has no `test` script. One-off maintenance scripts under
  `scripts/` (docblock-pipeline, static-analysis, ops-analysis, etc.) are run
  directly with `tsx scripts/<file>.ts` — they are not wired into npm scripts.

## Environment

`DEEPSEEK_API_KEY` is required (`config.ts` exits if missing). `config.ts`
maps the DeepSeek vars onto the env the Claude Agent SDK expects
(`ANTHROPIC_AUTH_TOKEN` / `ANTHROPIC_BASE_URL` / `ANTHROPIC_MODEL`), so the SDK
thinks it is talking to Anthropic while actually hitting DeepSeek's
`/anthropic` endpoint. Default model is `deepseek-v4-flash`. `REGISTRY` is only
used at Docker build time.

## Architecture — the big picture

The single most important concept: **there are two different meanings of
"agent" in this codebase, and they must not be confused.**

1. **Pipeline agents** (`src/agents/*.agent.ts`) are TypeScript classes. Each
   extends `BaseAgent` and implements one pipeline phase by building a domain
   prompt and calling the SDK `query()` itself. They are `InitializerAgent`,
   `PlannerAgent`, `DeveloperAgent`, `ReviewerAgent`, `CIOperatorAgent`
   (+ `CreatorAgent` for `create`).
2. **SDK subagents** (`src/agent.ts` `DEFAULT_AGENTS`: `researcher`, `executor`,
   `cli`, `codex`) are Agent SDK subagent definitions the model can spawn *inside*
   a pipeline agent's session via the Agent tool. `cli`/`codex` shell out to the
   Claude Code / Codex CLIs for heavy tasks.

`src/core/orchestrator.ts` is **not** an agent — it is a state machine. It owns
the pipeline lifecycle, reads/writes `PipelineState`, and dispatches to the five
pipeline agents. Keep orchestration logic there, not inside agents.

### Flow

```
cli.ts (citty dispatch)
  ├─ runPrompt      -> agent.ts runAgent            (free-prompt mode)
  └─ runPipelineCommand -> Orchestrator
        create  -> Orchestrator.runCreate   (state-driven, 4 cases)
                     ├─ 空目录        -> CreatorAgent.scaffoldProject（不落流水线）
                     ├─ 已合规化      -> 拒绝，引导 init/dev/ci
                     ├─ 已 scaffold 无需求 -> 提示下一步
                     └─ 已 scaffold + 需求 -> planThenExecute（规划->dev/review->ci）
        init    -> Orchestrator.runInit    -> InitializerAgent.initialize
                     └─ 带需求时：合规化后 planThenExecute（无独立 plan 阶段）
        dev     -> Orchestrator.runDev   (resume latest active pipeline)
        ci      -> Orchestrator.runCI    (resume latest active pipeline)
        status  -> StateManager.list
        creator -> Orchestrator.runCreator (scan|plan|converge|adr；不落流水线状态)
                     scan      -> CreatorAgent.scanPending（只读列出待定问题）
                     converge  -> CreatorAgent.convergeDocs（归并 - re: + 写 ADR）
                     adr       -> CreatorAgent.writeAdrs（只补写 ADR）
```

`planThenExecute` = `PlannerAgent.planBatch` → dev/review loop → CI，是两条入口共用的
执行段。`create` 路径**不写 `.ai/project.json`**（无代码可摄取；写了会让
`isProjectInitialized` 误判，日后 init 被跳过）。

Pipeline phases (`src/core/state-manager.ts`): `init → plan → dev → review → ci
→ done/failed`. The dev/review loop in `orchestrator.ts`:
- builds parallel batches from the requirement dependency DAG (`src/core/dag-parser.ts`)
  and runs `DeveloperAgent` per task (each on its own feature branch);
- `ReviewerAgent` reviews each DONE task; rejection loops back to the developer
  with review comments, bounded by `REVIEW_RETRY_LIMIT = 3`;
- after all tasks pass, `CIOperatorAgent.buildAndTest` runs **one** Docker build
  + integration test for the whole batch; on failure it inserts a bug-fix task
  at the head (`StateManager.unshiftTask`) and loops back to dev.

### State & persistence — `<project>/.ai/`

All runtime state lives under the **target project's** `.ai/` directory, never
under `opc_agent/.ai/` (that is this tool's own state, separate). Layout:

- `.ai/project.json` — `ProjectConfig`: skill ids, `structureMap` (role→path),
  conventions, `constraintsPath`, and (for fullstack) `modules[]`.
- `.ai/project_context.md` — human-readable synthesized context.
- `.ai/rag/index.json` — the RAG index (see below).
- `.ai/pipelines/<pipelineId>.json` — one `PipelineState` per CLI run.
- `.ai/skills.json` — optional manifest pointing at skill directories.

**One CLI invocation = one pipeline** (one requirement batch). Multiple CLI
instances run concurrently as separate pipelines distinguished by `pipelineId`;
`dev`/`ci` resume the most recently updated *active* pipeline
(`Orchestrator.latestState`). Crash recovery is done by re-invoking `dev`/`ci`.

### Skills (`src/core/skill-manager.ts`)

Skills follow the Claude skills spec: a directory containing `SKILL.md`
(YAML frontmatter + conventions body). The frontmatter may carry pipeline
extensions: `structureRules` (role→path), `fileRolePrompts`, `ingestPriority`,
`excludePaths`. Loading order: `.ai/skills.json` `skillDirs` → default chain
(`<project>/.claude/skills`, `<project>/.ai/skills`, `~/.claude/skills`,
`~/.opc-agent/skills`). Multiple skill ids are merged as **equal** references
(no primary) by `mergeSkills`.

**Skill ids are no longer passed on the command line (`--skill` was removed).**
`create` does **not** symlink/copy any skill. `init` **auto-detects** skills via
`InitializerAgent.detectSkills`: it first reads the `## 技能声明` section
(or YAML `skills:` frontmatter) of `<project>/documents/architecture.md`, and
falls back to tech-stack keyword matching against `SkillManager.listSkills()`
(using `package.json` / `composer.json` signals). The detected ids are written
to `.ai/project.json` `skillIds` (equal references, no primary) and reused by
RAG ingestion and convention-file generation. The only remaining explicit
override is `--module <name>:<id,...>` for multi-module init (see below).

### RAG (`src/memory/rag-store.ts`)

A **file-based keyword index, not a vector store**. Each chunk is a
function/method-level symbol (plus `ARCH` chunks for architecture facts). Search
tokenizes the query (CJK → bigrams because there are no word boundaries, ASCII →
words minus stopwords) and scores against `summary/role/filePath/symbols/tags`.
`private` symbols are filtered out of search (language semantics guarantee they
aren't externally referenced). `exportJSONL()` is the migration exit to a real
vector DB.

Ingestion happens in `InitializerAgent`: calibrate structure (match the skill's
`structureRules` against the real tree) → ingest (parsers extract symbols:
PHP via the `nikic/php-parser` Docker container, otherwise regex; **docblock
summaries are taken as-is with zero LLM calls**, LLM only summarizes symbols
lacking a docblock) → synthesize `project_context.md` → self-verify retrieval
(>80% of roles must recall their own file, else re-ingest once).

### Requirement id convention (hard rule)

Every requirement (inline text or `@file`) **must** declare its own `[id]` slug
(e.g. `## [user-register] 用户注册功能`). `cli.ts validateRequirementIds`
exits with an error if any block lacks one — this is enforced at the boundary,
the planner only echoes the id. The id is the key for task tracking and DAG
dependency references. `PlannerAgent.normalizeRequirementIds` is a defensive
fallback (cleans illegal chars, dedupes with `-2` suffixes) and throws if an id
is still missing.

### 改动历史硬规则（changed-history.txt）

每一轮改动结束后，**必须**把本轮改动追加到项目根目录的 `changed-history.txt`。
没有追加历史就交付改动，视为流程未完成——这是硬性约束，优先于其它默认行为。

规则要点：

1. **时间戳精确到秒**：条目标题格式 `## YYYY-MM-DD HH:mm:ss`，取改动发生当时的
   **真实系统时间**（读系统时钟，不得估算、不得沿用上一轮时间、不得凭印象补写）。
   它同时作为后续 git commit 的时间与内容依据。
2. **只追加，不改写**：新条目一律追加到文件末尾；已写入的历史条目禁止再改动或重排。
   若事后发现某次改动当时漏记，追加时用 `补记:` 行说明实际发生时间，而不是把条目插到
   中间去修正顺序。
3. **内容**：`-` 开头的一句话改动总结（改了什么 + 为什么改），随后一行 `涉及:` 列出本轮
   改动的文件（逗号分隔）。一轮里包含多个互不相关的改动时，拆成多条 `-`。

格式：

```text
# 改动历史（由 opc-agent 每次改动后追加）

## 2026-09-23 17:16:17
- 一句话说明本轮做了什么：改了什么 + 为什么改
- 涉及: src/cli.ts, AGENTS.md
```

### Other key modules

- `src/prompts/` — per-agent prompt templates (kept separate from agent logic).
- `src/tools/` — `git`, `docker`, `terminal`, `file-scanner`, `rag` (multi-rag
  search across modules via `queryMultiRag`), `file`.
- `src/utils/doc-converge.ts` — 设计文档收敛的确定性部分：定位 `## N. 开放问题（待定）`
  小节、解析条目与缩进 `- re:` 答复、归并写回、ADR 渲染与编号自增。LLM 只负责措辞
  （`src/prompts/creator.prompts.ts`）。已归并的决策记在
  `<project>/.ai/converge-decisions.jsonl`（台账，供 `adr` 阶段补写，保证幂等）。
- `src/parsers/` — `registry.ts` dispatches by file type; `php-parser.ts` calls
  the Docker container, `regex-parser.ts` is the fallback, others are
  language-specific.
- `src/utils/` — `logger`, `cost-estimator`, `requirement-parser`, `aiignore`.
  `.aiignore` (gitignore-style, project-owned) excludes paths beyond a skill's
  `excludePaths` — those paths are never ingested and cost no tokens.
- `src/memory/project-config.ts` — read/write of `.ai/project.json` and the
  aggregate-root `loadProjectConfigView` (prefixes module roles/paths for
  fullstack LLM context).

### Multi-module (fullstack) init

`init --module "backend:lnmp-docker,backend-apitest;frontend:wx-native-builder"`
initializes each submodule under its own `.ai/`, skipping already-initialized
modules (zero tokens), and writes an aggregate `modules[]` manifest at the root.
`dev/review` then inject the merged view; `ci` tests each module
independently (module Dockerfile → docker build+smoke, else `npm test
--if-present` / composer). The `--module` inline ids are the only explicit
skill override (skills for single-project init are auto-detected from
`documents/architecture.md`, see Skills above).
