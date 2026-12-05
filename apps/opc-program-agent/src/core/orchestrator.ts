/**
 * Orchestrator — the main program's control layer.
 *
 * State machine sequencing the pipeline phases (docs/02-WORKFLOW.md):
 *   init -> plan -> dev -> review -> ci -> done
 * with loop-backs: review rejection -> dev (fix task), CI failure -> dev
 * (bug-fix task inserted at head).
 *
 * Pipeline lifecycle: ONE CLI invocation = ONE requirement. Every
 * plan/run starts a fresh pipeline (its own pipelineId under
 * <project>/.ai/pipelines/), so multiple CLI instances can run
 * concurrently on the same project without clobbering each other;
 * pipelineId distinguishes concurrent instances. Crash recovery is
 * done via `dev` / `ci`, which continue the most recently updated
 * active pipeline (see latestState()).
 *
 * The orchestrator is NOT an agent — it reads/writes pipeline state and
 * dispatches to the five pipeline agents.
 */

import {
  StateManager,
  latestActivePipeline,
  type PipelineState,
  type Task,
} from "./state-manager.ts";
import { runDispatch } from "./dispatcher.ts";
import {
  isProjectInitialized,
  pipelinesDirPath,
  saveProjectConfig,
  loadProjectConfig,
  type ProjectConfig,
  type ModuleManifest,
} from "../memory/project-config.ts";
import { InitializerAgent } from "../agents/initializer.agent.ts";
import { CreatorAgent, classifyDirectoryState } from "../agents/creator.agent.ts";
import { PlannerAgent, type PlanResult } from "../agents/planner.agent.ts";
import { CIOperatorAgent } from "../agents/ci-operator.agent.ts";
import { ensureGitRepo } from "../tools/git.tool.ts";
import { createLogger } from "../utils/logger.ts";
import { parsePlanTasks } from "../utils/plan-md.ts";
import { renderPipelineTasksMd } from "../utils/pipeline-md.ts";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import type { ModuleSpec } from "../cli.ts"; // type-only，避免 cli -> orchestrator 运行时循环依赖

/** creator 的阶段：scan（只读）/ plan（落地 claude 上下文 + 调 plan 模式）/ converge（归并+ADR）/ adr（只补 ADR）/ codegen（据 .ai/plan.md 播种开发任务）。 */
export type CreatorStage = "scan" | "plan" | "converge" | "adr" | "codegen";

export interface OrchestratorOptions {
  projectPath: string;
  requirement?: string;
  /** 硬性约束文档路径（相对项目根），init 时写入 ProjectConfig，后续 Agent 自行读取。 */
  constraintsPath?: string;
  /** 多模块定义（init）：提供时逐模块 init，已初始化的模块跳过复用；聚合根写 modules[] 清单。 */
  moduleDefs?: ModuleSpec[];
  /**
   * init --docs-only：跳过昂贵的 RAG 重摄取，仅基于最新项目状态重新
   * 派生 AGENTS.md / CLAUDE.md / CODEBUDDY.md / README（防文档漂移）。
   */
  docsOnly?: boolean;
  /**
   * --local：不依赖远程仓库。仅校验本地 git 仓库 + 本地主分支（master/main 均可）；agent 在本地
   * feature/<id> 分支提交、由 ReviewerAgent 本地归并主分支，不 fetch/push 远程。
   * 默认（false）仍要求 origin remote + origin/<主分支>，并向远程推送自有分支。
   */
  local?: boolean;
  /**
   * --task：仅开发匹配的任务，其余保持原状（不认领）。选择器语法（逗号或空格分隔多项，OR）：
   *   - 精确 id：M0-1
   *   - id 前缀：M0- / M （前缀匹配）
   *   - 状态关键字：TODO / ASSIGNED / DEVELOPING / DEV_ERROR / SELF_TESTED / PR_SUBMITTED / PR_REVIEWING / PR_REJECTED / PR_APPROVED / BLOCKED
   * 不传则按 DAG 整批开发（原行为）。
   */
  taskFilter?: string;
  /**
   * --concurrency：每批次并发 DeveloperAgent 上限（仅限制开发阶段并发）。
   * 不传（或 <=0）则不限速，整批 Promise.all 并发（原行为）。
   */
  concurrency?: number;
}

export interface OrchestratorResult {
  ok: boolean;
  /** 涉及的流水线状态；提前失败（如缺参）时为 null（不落盘）。 */
  state: PipelineState | null;
  message: string;
}

// 任务选择器与硬错误判定已抽到 src/core/task-filter.ts（派发器/巡检员共用，避免循环依赖）。
// 进程内 dev/review 循环已由派发器（src/core/dispatcher.ts）取代：dev 派完即退，
// 开发与审查在独立 dev-worker 进程里跑，故本文件不再需要 mapLimit / REVIEW_RETRY_LIMIT。

export class Orchestrator {
  private readonly logger = createLogger({ level: "info" }).child("Orchestrator");
  private readonly stateManager: StateManager;
  private readonly initializer = new InitializerAgent();
  private readonly creator = new CreatorAgent();
  private readonly planner = new PlannerAgent();
  private readonly ciOperator = new CIOperatorAgent();

  readonly opts: OrchestratorOptions;

  constructor(opts: OrchestratorOptions) {
    this.opts = opts;
    this.stateManager = new StateManager(pipelinesDirPath(opts.projectPath));
  }

  /**
   * create：**从零创建**路径。全部由目标目录状态判别该做哪一步（不新增 CLI 参数）：
   *   - 不存在 / 空 → 仅 scaffold，提示用户填充设计文档（**不落流水线**）；
   *   - 仅隐藏项（如只有 .git）→ 拒绝：不是安全的空目录，不覆盖；
   *   - 非空且已合规化（有 .ai/project.json）→ 拒绝，引导走 init / dev / ci；
   *   - 非空、未合规化（脚手架态）+ 需求 → 规划 → dev/review → ci；
   *   - 非空、未合规化、无需求 → 提示下一步用法。
   *
   * create 路径**不写 .ai/project.json**：从零项目没有代码可摄取，一旦伪造
   * config，`isProjectInitialized` 会误判为已合规化，日后真有代码时 init 被跳过。
   */
  async runCreate(): Promise<OrchestratorResult> {
    const { projectPath, requirement } = this.opts;
    try {
      ensureGitRepo(projectPath, !(this.opts.local ?? false));
    } catch (e) {
      return this.fail((e as Error).message);
    }
    const dirState = classifyDirectoryState(projectPath);

    if (dirState === "hidden-only") {
      return this.fail(
        `create 目标目录仅包含隐藏项（如 .git / .vscode），不是安全的空目录，create 不会覆盖：${projectPath}`,
      );
    }

    if (dirState === "missing" || dirState === "empty") {
      const created = this.creator.scaffoldProject(projectPath);
      if (!created.ok) return { ok: false, state: null, message: created.message };
      return {
        ok: true,
        state: null,
        message:
          `${created.message}\n下一步：请自行填充 documents/architecture.md（含「## 0. 技能声明」）` +
          `与 documents/business/README.md，填好后执行 ` +
          `opc-agent create ${projectPath} "[id] 需求" 开始规划。`,
      };
    }

    if (isProjectInitialized(projectPath)) {
      return this.fail(
        `目标已是合规化项目（存在 .ai/project.json）：${projectPath}。create 仅用于从零创建；` +
          `请用 opc-agent init / dev / ci 继续迭代。`,
      );
    }

    if (!requirement) {
      return {
        ok: true,
        state: null,
        message:
          `项目骨架已就绪：${projectPath}。请确认已填充 documents/architecture.md 与 ` +
          `documents/business/README.md，然后执行 opc-agent create ${projectPath} "[id] 需求" 开始规划。`,
      };
    }

    // 脚手架态 + 需求：本轮 CLI 运行的独立流水线（断点恢复走 dev / ci 命令）。
    const pipeline = this.stateManager.create(projectPath, undefined, requirement);
    return this.planThenExecute(pipeline.pipelineId, requirement);
  }

  /**
   * creator：设计文档收敛（scan / converge / adr）。
   * 文档级幂等命令，**不落流水线状态**——否则 latestActivePipeline 会把它当作
   * dev / ci 的续跑目标。
   */
  async runCreator(stage: CreatorStage): Promise<OrchestratorResult> {
    const { projectPath } = this.opts;
    switch (stage) {
      case "scan": {
        const report = this.creator.scanPending(projectPath);
        return { ok: report.ok, state: null, message: report.message };
      }
      case "converge": {
        const res = await this.creator.convergeDocs(projectPath);
        return { ok: res.ok, state: null, message: res.message };
      }
      case "plan": {
        const res = await this.creator.planProject(projectPath);
        return { ok: res.ok, state: null, message: res.message };
      }
      case "adr": {
        const message = await this.creator.writeAdrs(projectPath);
        return { ok: true, state: null, message };
      }
      case "codegen": {
        return this.seedPlanPipeline(projectPath);
      }
    }
  }

  /**
   * codegen：把已验收的 `.ai/plan.md` 解析成开发任务、灌入一条新流水线（phase=dev），
   * 供后续 `dev` 命令按依赖顺序执行。不在此直接跑 dev 循环——重型执行与播种解耦，
   * 既复用已验证的 dev/review/CI 引擎，也便于在无法跑完整构建的环境里先确认播种结果。
   *
   * 依赖关系按里程碑：M(k) 的任务依赖 M(k-1) 的全部任务（里程碑内可并行、跨里程碑串行），
   * 与计划正文「M0 地基 → M1 …」的依赖顺序一致。
   */
  private seedPlanPipeline(projectPath: string): OrchestratorResult {
    const planPath = join(projectPath, ".ai", "plan.md");
    if (!existsSync(planPath)) {
      return this.fail("未找到 .ai/plan.md，请先运行 creator <p> plan 生成并验收建设计划。");
    }
    const parsed = parsePlanTasks(planPath);
    if (parsed.length === 0) {
      return this.fail(
        "未能从 .ai/plan.md 解析出任何 Mx-y 任务，请检查计划格式（需含「## 2. 里程碑」任务表）。",
      );
    }

    const byMilestone = new Map<number, string[]>();
    for (const t of parsed) {
      const arr = byMilestone.get(t.milestone) ?? [];
      arr.push(t.id);
      byMilestone.set(t.milestone, arr);
    }
    const now = new Date().toISOString();
    const tasks: Task[] = parsed.map((t) => ({
      id: t.id,
      description: t.title,
      technicalSpec:
        `本任务来自 .ai/plan.md 编号 ${t.id}。实现前请先阅读项目根目录的 \`.ai/plan.md\`：` +
        `定位「里程碑」章节中编号 ${t.id} 的任务，严格按其任务描述、目录范围、可验证判据实现；` +
        `并参考计划中的 API 端点清单与数据模型章节。全局约束见 .claude/considerations-cn.md 与 CLAUDE.md。` +
        `【目录落地红线（硬性，见 considerations-cn.md §8）】：后端 PHP 代码一律放在 \`backend/\` 下` +
        `（如 \`backend/src/app/...\`、\`backend/src/public/index.php\`）；前端微信小程序代码一律放在` +
        `\`frontend/miniprogram/\` 下，其 npm 工具链（package.json/tsconfig/jest/project.config.json/node_modules/test/typings/scripts）前置到 \`frontend/\`；` +
        `跨切面共享件（docker/、docker-compose*.yml、.env*）作为后端构建上下文置于 \`backend/\`。` +
        `严禁把前后端代码铺在仓库根目录或互相混放。规划表「目录」列已带 backend/、frontend/ 前缀，务必对齐。` +
        `原始任务行：${t.rawRow}`,
      dependencies: (byMilestone.get(t.milestone - 1) ?? []).slice(),
      status: "TODO",
      createdAt: now,
      updatedAt: now,
    }));

    const state = this.stateManager.create(
      projectPath, undefined, "依据 .ai/plan.md 实现建设计划",
    );
    state.tasks = tasks;
    state.requirements = tasks.map((t) => t.id);
    state.phase = "dev";
    state.costEstimate = { tshirt: "—", tokens: 0, hours: 0, costUsd: 0 };
    this.stateManager.save(state);
    this.syncPlanTasksMd(state.pipelineId);

    const maxMilestone = Math.max(...parsed.map((p) => p.milestone));
    return {
      ok: true,
      state,
      message:
        `已据 .ai/plan.md 解析并生成 ${tasks.length} 个开发任务（里程碑 M0–M${maxMilestone}），` +
        `流水线已建（phase=dev，跨里程碑串行、里程碑内并行）。\n` +
        `下一步运行 \`opc-agent dev ${projectPath}\` 开始按依赖顺序写码；` +
        `可随时用 \`opc-agent status ${projectPath}\` 查看进度。`,
    };
  }

  /**
   * plan → 派发（dev）→ **停下**，后续由用户手工推进。create（从零）与 init（合规化后迭代）共用。
   *
   * 派发器是「派完即退」，因此不再在本进程内接着跑 CI（否则 CI 会在执行进程还没写完时就开始）。
   * 推进方式：再次运行 `opc-agent dev <project>`（审查已完成的 + 补派下一批），
   * CI 用 `opc-agent ci <project>` 手工触发。
   */
  private async planThenExecute(
    pipelineId: string,
    requirement: string,
  ): Promise<OrchestratorResult> {
    const { projectPath } = this.opts;

    // ── plan ──────────────────────────────────────────────────────────
    const plan = await this.planner.planBatch(projectPath, requirement);
    this.persistPlan(pipelineId, plan);
    this.stateManager.updatePhase(pipelineId, "dev");
    this.logger.info(
      `planned: ${plan.requirements.length} requirements, estimate ${plan.costEstimate.tshirt} (${plan.costEstimate.hours}h)`,
    );

    // ── 派发（派完即退，不阻塞等待执行进程）────────────────────────────
    const dispatched = await runDispatch({
      projectPath,
      local: this.opts.local ?? false,
      taskFilter: this.opts.taskFilter,
      concurrency: this.opts.concurrency,
    });
    const state = this.stateManager.load(pipelineId);
    return {
      ok: dispatched.ok,
      state,
      message:
        `${dispatched.message}\n` +
        `执行进程已在后台运行：用 \`opc-agent supervise ${projectPath}\` 盯进度；\n` +
        `有任务完成后再运行 \`opc-agent dev ${projectPath}\` 触发审查并继续派发；\n` +
        `全部完成后用 \`opc-agent ci ${projectPath}\` 手工触发构建与测试。`,
    };
  }

  /** Phase 0 only. 已初始化则直接跳过（不创建流水线）。 */
  async runInit(): Promise<OrchestratorResult> {
    const { projectPath, moduleDefs } = this.opts;
    try {
      ensureGitRepo(projectPath, !(this.opts.local ?? false));
    } catch (e) {
      return this.fail((e as Error).message);
    }
    if (moduleDefs?.length) {
      return this.runMultiModuleInit(projectPath, moduleDefs);
    }
    // docs-only 必须先于"已初始化则跳过"判定：它的用途正是给**已初始化**
    // 的项目基于最新状态重新派生约定文件（AGENTS/CLAUDE/CODEBUDDY/README），
    // 跳过昂贵 RAG 重摄取。要求项目已写入 .ai/project.json（含 skillIds）。
    if (this.opts.docsOnly) {
      const derived = this.initializer.regenerateConventionFiles(projectPath);
      if (!derived.ok) {
        return { ok: false, state: null, message: `约定文件重新派生失败: ${derived.errors.join("; ")}` };
      }
      return { ok: true, state: null, message: "约定文件已重新派生（跳过 RAG 重摄取）。" };
    }
    // 已合规化：不带需求则是空操作；带需求则跳过合规化，直接进入迭代
    // （init 之后不再有独立的 plan 阶段）。
    if (isProjectInitialized(projectPath)) {
      if (!this.opts.requirement) {
        return { ok: true, state: null, message: "项目已初始化，跳过。" };
      }
      const existing = this.stateManager.create(
        projectPath, undefined, this.opts.requirement,
      );
      const executed = await this.planThenExecute(
        existing.pipelineId, this.opts.requirement,
      );
      return {
        ...executed,
        message: `项目已初始化，跳过合规化；${executed.message}`,
      };
    }
    const state = this.stateManager.create(projectPath, undefined, this.opts.requirement);
    const result = await this.initializer.initialize(projectPath, this.opts.constraintsPath);
    if (!result.success) {
      this.stateManager.updatePhase(state.pipelineId, "failed");
      return { ok: false, state, message: `初始化失败: ${result.errors.join("; ")}` };
    }
    const initMessage =
      `初始化完成: ${result.ragStats?.totalFiles ?? 0} files / ${result.ragStats?.totalChunks ?? 0} chunks`;

    // 带需求：合规化后直接进入迭代（plan → dev/review → ci），无需再跑 plan。
    if (this.opts.requirement) {
      this.stateManager.updatePhase(state.pipelineId, "plan");
      const executed = await this.planThenExecute(
        state.pipelineId, this.opts.requirement,
      );
      return { ...executed, message: `${initMessage}；${executed.message}` };
    }

    // 不带需求：init 是终态流水线——成功后直接置 done，避免 status 将其视为活跃、
    // dev/ci 误将其作为续跑目标。
    this.stateManager.updatePhase(state.pipelineId, "done");
    return { ok: true, state, message: initMessage };
  }

  /**
   * 多模块 init：逐模块初始化（复用已初始化的模块，零 tokens 消耗），
   * 最后在聚合根写 modules[] 清单（.ai/project.json）。
   * 部分失败时仍写已成功模块的清单，返回 ok:false 提示重跑（重跑幂等：
   * 成功的模块 skip，失败的模块重试）。
   */
  private async runMultiModuleInit(
    projectPath: string,
    moduleDefs: ModuleSpec[],
  ): Promise<OrchestratorResult> {
    const manifests: ModuleManifest[] = [];
    const errors: string[] = [];
    const summary: string[] = [];

    for (const spec of moduleDefs) {
      const modulePath = join(projectPath, spec.name);
      if (!existsSync(modulePath)) {
        mkdirSync(modulePath, { recursive: true }); // 模块目录不存在则创建
      }
      if (isProjectInitialized(modulePath)) {
        this.logger.info(`模块 ${spec.name} 已初始化，跳过（复用现有分析，不消耗 tokens）`);
        const existing = loadProjectConfig(modulePath);
        manifests.push({
          name: spec.name,
          path: spec.name,
          skillIds: existing?.skillIds?.length ? existing.skillIds : spec.skillIds,
        });
        summary.push(`${spec.name} (复用)`);
        continue;
      }
      this.logger.info(`初始化模块 ${spec.name}：${spec.skillIds.join(", ")}`);
      const result = await this.initializer.initialize(
        modulePath, this.opts.constraintsPath, spec.skillIds,
      );
      if (!result.success) {
        errors.push(`模块 ${spec.name}: ${result.errors.join("; ")}`);
        continue;
      }
      manifests.push({ name: spec.name, path: spec.name, skillIds: spec.skillIds });
      summary.push(
        `${spec.name} (${result.ragStats?.totalFiles ?? 0} files / ${result.ragStats?.totalChunks ?? 0} chunks)`,
      );
    }

    if (manifests.length === 0) {
      return this.fail(`所有模块初始化失败: ${errors.join("; ")}`);
    }

    // 聚合根清单：代码在模块内，聚合层 structureMap 为空。
    const allSkillIds = [...new Set(manifests.flatMap((m) => m.skillIds))];
    const rootConfig: ProjectConfig = {
      projectName: projectPath.split(/[\\/]/).pop() || projectPath,
      basePath: projectPath,
      activeSkillId: allSkillIds[0],
      skillIds: allSkillIds,
      modules: manifests,
      status: "ready_for_maintenance",
      structureMap: {},
      customConventions: "多模块项目：代码与约定在各模块 .ai/ 中，聚合层仅维护模块清单。",
      ragVersion: "1.0.0",
      initializedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      projectType: "fullstack",
      constraintsPath: this.opts.constraintsPath,
    };
    saveProjectConfig(projectPath, rootConfig);
    this.logger.info(`aggregated root config written: ${manifests.length} modules`);

    const message = `多模块初始化完成: ${summary.join(" | ")}`;
    if (errors.length) {
      return {
        ok: false,
        state: null,
        message: `${message}；失败模块: ${errors.join("；")}（重跑将跳过已成功的模块）`,
      };
    }
    return { ok: true, state: null, message };
  }

  /**
   * dev 命令 = **派发器**：审查已完成任务 → 按可用并行数派发并启动 dev-worker 进程 → 立即返回。
   * 不再在本进程内阻塞地跑开发与审查（完成/异常由巡检员汇报，补派靠再次运行本命令）。
   *
   * 注：create/init 的自动链（planThenExecute）仍走进程内 runDevReviewLoop——那条链会在
   * dev 完成后紧接着跑 CI，而派发器是「派完即退」，语义不兼容，故暂不切换。
   */
  async runDev(): Promise<OrchestratorResult> {
    const { projectPath } = this.opts;
    const state = this.latestState(projectPath);
    const r = await runDispatch({
      projectPath,
      local: this.opts.local ?? false,
      taskFilter: this.opts.taskFilter,
      concurrency: this.opts.concurrency,
    });
    return {
      ok: r.ok,
      state: this.stateManager.load(state.pipelineId),
      message: r.message,
    };
  }

  /** Phase 3 only. */
  async runCI(): Promise<OrchestratorResult> {
    const { projectPath } = this.opts;
    try {
      ensureGitRepo(projectPath, !(this.opts.local ?? false));
    } catch (e) {
      return this.fail((e as Error).message);
    }
    const state = this.latestState(projectPath);
    const ci = await this.ciOperator.buildAndTest(projectPath);
    const final = ci.ok
      ? this.stateManager.updatePhase(state.pipelineId, "done")
      : this.stateManager.updatePhase(state.pipelineId, "dev");
    return {
      ok: ci.ok,
      state: final,
      message: ci.ok
        ? `CI 完成: ${ci.dockerImage}`
        : `CI 失败: ${ci.testOutput.slice(0, 300)}`,
    };
  }

  // ── helpers ───────────────────────────────────────────────────────────

  private fail(message: string): OrchestratorResult {
    this.logger.error(message);
    return { ok: false, state: null, message };
  }

  /** 续跑目标：最近更新的活跃流水线（done/failed 视为终态不参与）。 */
  private latestState(projectPath: string): PipelineState {
    const active = latestActivePipeline(
      this.stateManager.list().filter((s) => s.projectPath === projectPath),
    );
    if (!active) {
      throw new Error(
        `没有进行中的流水线状态，请先运行 opc-agent create <project> "[id] 需求" ` +
          `或 opc-agent init <project> "[id] 需求"`,
      );
    }
    return active;
  }

  private persistPlan(pipelineId: string, plan: PlanResult): void {
    const state = this.stateManager.load(pipelineId);
    // 一个 requirement = 一个 dev 任务；DAG 表达需求间依赖。
    state.tasks = this.planner.buildRequirementTasks(plan.requirements);
    // 需求 id 列表：状态追踪键（与 task.id 一致）。
    state.requirements = plan.requirements.map((r) => r.id);
    state.costEstimate = {
      tshirt: plan.costEstimate.tshirt,
      tokens: plan.costEstimate.tokens,
      hours: plan.costEstimate.hours,
      costUsd: plan.costEstimate.costUsd,
    };
    this.stateManager.save(state);
  }

  /**
   * 把当前流水线任务刷新为 `.ai/plan-tasks.md`（人类友好清单）。
   * 非致命：失败仅告警，不阻断 dev 循环。codegen 播种与每次 dev 循环结束都会调用。
   */
  private syncPlanTasksMd(pipelineId: string): void {
    try {
      const state = this.stateManager.load(pipelineId);
      const outPath = join(state.projectPath, ".ai", "plan-tasks.md");
      mkdirSync(dirname(outPath), { recursive: true });
      writeFileSync(outPath, renderPipelineTasksMd(state), "utf-8");
    } catch (e) {
      this.logger.warn(
        `plan-tasks.md 刷新失败（非致命）: ${(e as Error).message}`,
      );
    }
  }

}
