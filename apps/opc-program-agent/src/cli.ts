import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineCommand } from "citty";
import { loadConfig } from "./config.ts";
import { runAgent, type AgentOptions } from "./agent.ts";
import { Orchestrator, type OrchestratorResult } from "./core/orchestrator.ts";
import { classifyDirectoryState } from "./agents/creator.agent.ts";
import { latestActivePipeline, isTaskComplete } from "./core/state-manager.ts";
import { runWorker } from "./core/worker.ts";
import { runSupervise } from "./core/supervisor.ts";
import { parseRequirementBlocks } from "./utils/requirement-parser.ts";

/** opc_agent 安装根（src/cli.ts 的上级）。内置通用规则文件（如 considerations-cn.md）现置于 vendor/awesome_coding_skills/prompts/，resolveConstraintsPath 对相对路径回退至此。 */
const AGENT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** 多模块定义：模块名 + 注入技能（仅 --module 内联声明，顶层不再有 --skill）。 */
export interface ModuleSpec {
  name: string;
  skillIds: string[];
}

/**
 * 解析 --module 参数：分号 ; 分隔多个模块，冒号分隔模块名与技能，逗号分隔技能。
 * 例：`backend:lnmp-docker,lnmp-unittest;frontend:wx-native-builder`
 * 同名模块后者覆盖（去重）。
 */
export function parseModuleSpecs(raw: string): ModuleSpec[] {
  const specs: ModuleSpec[] = [];
  for (const part of raw.split(";")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const colonIdx = trimmed.indexOf(":");
    if (colonIdx <= 0) {
      console.error(`--module 语法错误（应为 <name>:<skill1,skill2>）："${trimmed}"`);
      process.exit(1);
    }
    const name = trimmed.slice(0, colonIdx).trim();
    const skillIds = trimmed
      .slice(colonIdx + 1)
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (!/^[a-zA-Z0-9_-]+$/.test(name)) {
      console.error(`--module 名称不合法（仅字母/数字/下划线/连字符）："${name}"`);
      process.exit(1);
    }
    specs.push({ name, skillIds });
  }
  const seen = new Map<string, ModuleSpec>();
  for (const s of specs) seen.set(s.name, s);
  return [...seen.values()];
}

/**
 * 约束文档路径解析：绝对路径直接用；相对路径先试 cwd（项目自带约束），
 * 再试 opc_agent 安装根下的 vendor/awesome_coding_skills/prompts/（内置通用规则，如 considerations-cn.md）。
 */
function resolveConstraintsPath(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  if (isAbsolute(raw)) return raw;
  const cwdPath = resolve(process.cwd(), raw);
  if (existsSync(cwdPath)) return cwdPath;
  const agentPath = resolve(AGENT_ROOT, raw);
  if (existsSync(agentPath)) return agentPath;
  console.warn(
    `未找到约束文件（cwd 与 opc_agent 根均无）：${raw}，按原样存储，消费端读取时可能报错`,
  );
  return raw;
}

const PERMISSION_MODES = [
  "default",
  "acceptEdits",
  "bypassPermissions",
  "plan",
  "dontAsk",
] as const;

/**
 * 流水线命令。两条入口路径互不重叠：
 *   create = 从零创建（scaffold → 人填文档 → 规划 → 实施）
 *   init   = 已有代码库合规化（可带需求直达迭代）
 * plan 已并入 create，run 由两条路径取代，故不再作为命令存在。
 */
const PIPELINE_COMMANDS = [
  "create",
  "creator",
  "init",
  "dev",
  "dev-worker",
  "pr-review",
  "supervise",
  "ci",
  "status",
] as const;

/** creator 的阶段参数：scan（列出待定）/ plan（落地 claude 上下文 + 调 plan 模式）/ converge（归并已回答 + 写 ADR）/ adr（只补 ADR）/ codegen（据 .ai/plan.md 播种开发任务）。 */
const CREATOR_STAGES = ["scan", "plan", "converge", "adr", "codegen"] as const;
type CreatorStage = (typeof CREATOR_STAGES)[number];
type PipelineCommand = (typeof PIPELINE_COMMANDS)[number];

function resolveProjectPath(p: string): string {
  return isAbsolute(p) ? p : resolve(process.cwd(), p);
}

/**
 * Requirement input: plain inline text, or `@<path>` to read from a text
 * file (absolute or cwd-relative). Errors exit with a usage message.
 */
function resolveRequirement(req: string | undefined): string | undefined {
  if (req === undefined) return undefined;
  if (!req.startsWith("@")) return req;
  const path = req.slice(1).trim();
  if (!path) {
    console.error("用法: requirement 以 @ 开头时需给出文件路径，如 @docs/requirements.md");
    process.exit(1);
  }
  if (!existsSync(path)) {
    console.error(`需求文件不存在: ${path}`);
    process.exit(1);
  }
  const content = readFileSync(path, "utf-8").trim();
  if (!content) {
    console.error(`需求文件为空: ${path}`);
    process.exit(1);
  }
  return content;
}

const REQUIREMENT_ID_CONVENTION = `格式约定：每条需求必须以方括号 slug 声明唯一 id（小写字母/数字/连字符），例如：
  ## [user-register] 用户注册功能
  1. [order-payment] 订单支付
  [refund] 退款流程`;

/**
 * Hard requirement: every requirement block must carry its own `[id]`
 * marker. Missing ids exit with the convention printed (no LLM fallback —
 * the input owns the id; the planner only echoes it).
 */
function validateRequirementIds(text: string | undefined): void {
  if (!text) return; // requireArg 已保证非空，双保险
  const missing = parseRequirementBlocks(text).filter((b) => !b.id);
  if (missing.length === 0) return;
  console.error(`需求缺少 id（共 ${missing.length} 条）：`);
  for (const b of missing) {
    console.error(`  - "${b.title.slice(0, 60)}"`);
  }
  console.error(REQUIREMENT_ID_CONVENTION);
  process.exit(1);
}

// ── default prompt mode: opc-agent "prompt" ────────────────────────────

type PromptArgs = {
  prompt: string;
  model?: string;
  system?: string;
  "max-turns"?: string;
  "permission-mode"?: string;
  tool?: string;
  cwd?: string;
  quiet?: boolean;
  agent?: boolean;
  "bare-cli"?: boolean;
  codex?: boolean;
};

async function runPrompt(args: PromptArgs): Promise<void> {
  loadConfig();

  const options: AgentOptions = {
    prompt: args.prompt,
    model: args.model ?? process.env.ANTHROPIC_MODEL,
    systemPrompt: args.system,
    maxTurns: Number(args["max-turns"]),
    permissionMode: args["permission-mode"] as AgentOptions["permissionMode"],
    allowedTools: args.tool
      ? args.tool.split(",").map((t) => t.trim()).filter(Boolean)
      : undefined,
    cwd: args.cwd,
    quiet: args.quiet,
    agents: args.agent,
    bareCli: args["bare-cli"],
    codexCli: args.codex,
  };

  const summary = await runAgent(options);

  console.log(
    `\n[result] ${summary.ok ? "success" : summary.subtype} | ` +
      `turns=${summary.numTurns} ` +
      `cost=$${summary.totalCostUsd.toFixed(4)} ` +
      `duration=${(summary.durationMs / 1000).toFixed(1)}s`,
  );

  if (!summary.ok) {
    if (summary.errors.length) console.error(summary.errors.join("\n"));
    process.exitCode = 1;
  }
}

function ensureInitTargetIsExistingProject(projectPath: string): void {
  const state = classifyDirectoryState(projectPath);

  if (state === "missing") {
    console.error(`init 目标目录不存在：${projectPath}。请指定已存在的项目目录。`);
    process.exit(1);
  }

  if (state === "empty") {
    console.error(`init 目标目录为空：${projectPath}。请指定已存在且包含项目内容的目录。`);
    process.exit(1);
  }

  if (state === "hidden-only") {
    console.error(`init 目标目录存在，但仅包含隐藏项（如 .git / .vscode）；它看起来像空目录，无法初始化已有项目：${projectPath}`);
    process.exit(1);
  }
}

async function runCreateCommand(args: Record<string, unknown>): Promise<void> {
  const project = args.project as string | undefined;

  requireArg(project, 'create <project> ["[id] 需求"|@file]');

  // requirement 可选：缺省即"仅出骨架并提示填文档"这一段，由 Orchestrator
  // 依据目录状态判别（不新增 CLI 参数）。
  const requirement = resolveRequirement(args.requirement as string | undefined);
  validateRequirementIds(requirement);

  const orch = new Orchestrator({
    projectPath: resolveProjectPath(project),
    requirement,
    local: args.local === true,
  });
  printPipelineResult(await orch.runCreate());
}

async function runPipelineCommand(
  cmd: PipelineCommand,
  args: Record<string, unknown>,
): Promise<void> {
  loadConfig();
  const project = args.project as string | undefined;
  const requirement = args.requirement as string | undefined;
  const projectPath = project ? resolveProjectPath(project) : undefined;
  const constraintsPath = args.constraints as string | undefined;
  const resolvedConstraints = resolveConstraintsPath(constraintsPath);
  // 多模块定义（init）：--module 内联声明技能（如 backend:lnmp-docker,lnmp-unittest）；
  // 顶层不再有 --skill 参数——技能由 init 依据 architecture.md 或项目实际代码自动判别。
  const moduleDefs = args.module
    ? parseModuleSpecs(args.module as string)
    : undefined;

  let result: OrchestratorResult;
  switch (cmd) {
    case "create": {
      await runCreateCommand(args);
      return;
    }
    case "creator": {
      requireArg(project, "creator <project> [scan|plan|converge|adr|codegen]");
      // 阶段：--stage 显式给，也认第三 positional（creator <p> plan）。
      // 注意 stage 无 default——否则默认值会盖掉 positional。
      const stage = ((args.stage ?? requirement ?? "scan") as string) as CreatorStage;
      if (!(CREATOR_STAGES as readonly string[]).includes(stage)) {
        console.error(`未知阶段: ${stage}。可选: ${CREATOR_STAGES.join("|")}`);
        process.exit(1);
      }
      const orch = new Orchestrator({ projectPath: resolveProjectPath(project) });
      result = await orch.runCreator(stage);
      break;
    }
    case "init": {
      requireArg(
        project,
        'init <project> ["[id] 需求"|@file] [--module <name:ids[;...]>] [--constraints <path>] [--docs-only]',
      );
      const resolvedProjectPath = resolveProjectPath(project);
      ensureInitTargetIsExistingProject(resolvedProjectPath);
      // requirement 可选：带上则合规化后直接进入迭代（无需独立 plan 阶段）。
      const resolved = resolveRequirement(requirement);
      validateRequirementIds(resolved);
      const orch = new Orchestrator({
        projectPath: resolvedProjectPath,
        requirement: resolved,
        moduleDefs,
        constraintsPath: resolvedConstraints,
        docsOnly: args["docs-only"] === true,
        local: args.local === true,
      });
      result = await orch.runInit();
      break;
    }
    case "dev": {
      requireArg(project, "dev <project>");
      const concurrencyRaw = args.concurrency ? parseInt(String(args.concurrency), 10) : undefined;
      // --task 优先；无 --task 时，dev 命令未使用的第 3 个位置参数（requirement 槽）作为任务筛选回退，
      // 以兼容 `opc-agent dev <项目> M0-1` 这种直觉写法。
      const taskFilter =
        args.task ? String(args.task) : args.requirement ? String(args.requirement) : undefined;
      const orch = new Orchestrator({
        projectPath: resolveProjectPath(project),
        local: args.local === true,
        taskFilter,
        concurrency: Number.isFinite(concurrencyRaw) ? (concurrencyRaw as number) : undefined,
      });
      result = await orch.runDev();
      break;
    }
    case "dev-worker": {
      // 执行进程：由派发器 spawn，一个进程只做一个任务，跑完即退。
      // 也可手工运行以补跑某个任务：dev-worker <project> --task M0-2
      // --submit-only：跳过开发，直接对已完成的 feature/<id> 分支提出 PR（归正后补提 PR 用）。
      requireArg(project, "dev-worker <project> --task <taskId> [--submit-only]");
      const taskId = args.task ? String(args.task) : undefined;
      if (!taskId) {
        console.error("dev-worker 需要 --task <taskId>");
        process.exit(1);
      }
      const w = await runWorker({
        projectPath: resolveProjectPath(project),
        taskId,
        local: args.local === true,
        submitOnly: args["submit-only"] === true,
      });
      console.log(w.message);
      process.exit(w.ok ? 0 : 1);
    }
    case "pr-review": {
      // 审核进程：由派发器 spawn（codex 驱动），一个进程只审一个已提 PR 的任务。
      // 也可手工运行以补审：pr-review <project> --task M0-2 [--post] [--merge]
      requireArg(project, "pr-review <project> --task <taskId>");
      const taskId = args.task ? String(args.task) : undefined;
      if (!taskId) {
        console.error("pr-review 需要 --task <taskId>");
        process.exit(1);
      }
      const { PrReviewerAgent } = await import("./agents/pr-reviewer.agent.ts");
      const r = await new PrReviewerAgent().review({
        projectPath: resolveProjectPath(project),
        taskId,
        post: args.post === true,
        merge: args.merge === true,
        local: args.local === true,
      });
      console.log(r.message);
      process.exit(r.ok ? 0 : 1);
    }
    case "supervise": {
      // 巡检员：长期运行，汇报新派发/完成/失败/异常/进程死亡/停滞（飞书推送），不自动处理。
      requireArg(project, "supervise <project> [--interval <sec>] [--once]");
      const intervalRaw = args.interval ? parseInt(String(args.interval), 10) : undefined;
      await runSupervise({
        projectPath: resolveProjectPath(project),
        intervalSec: Number.isFinite(intervalRaw) ? (intervalRaw as number) : undefined,
        once: args.once === true,
      });
      return;
    }
    case "ci": {
      requireArg(project, "ci <project>");
      const orch = new Orchestrator({
        projectPath: resolveProjectPath(project),
        local: args.local === true,
      });
      result = await orch.runCI();
      break;
    }
    case "status": {
      requireArg(project, "status <project>");
      const { StateManager } = await import("./core/state-manager.ts");
      const { pipelinesDirPath } = await import("./memory/project-config.ts");
      const states = new StateManager(
        pipelinesDirPath(resolveProjectPath(project)),
      ).list();
      if (states.length === 0) {
        console.log("无流水线状态。");
        return;
      }
      // 续跑目标：最近更新的活跃流水线（与 Orchestrator.latestState 共用同一判定）。
      const latestId = latestActivePipeline(states)?.pipelineId;
      for (const s of states) {
        const done = s.tasks.filter((t) => isTaskComplete(t.status)).length;
        const mark = s.pipelineId === latestId ? " *" : "";
        const reqs = s.requirements?.length ?? (s.requirement ? 1 : 0);
        console.log(
          `[${s.pipelineId.slice(0, 8)}] phase=${s.phase} round=${s.round ?? 0} reqs=${reqs} req=${s.requirements?.join(",") ?? ""} tasks=${done}/${s.tasks.length} updated=${s.updatedAt.slice(5, 16).replace("T", " ")}${mark}`,
        );
      }
      if (latestId) console.log("* = 最近活跃流水线（dev / ci 将续跑此条）");
      return;
    }
  }
  printPipelineResult(result);
}

function requireArg(value: string | undefined, usage: string): asserts value is string {
  if (!value) {
    console.error(`缺少参数。用法: opc-agent ${usage}`);
    process.exit(1);
  }
}

function printPipelineResult(result: { ok: boolean; message: string }): void {
  console.log(`\n[pipeline] ${result.ok ? "success" : "failed"} | ${result.message}`);
  if (!result.ok) process.exitCode = 1;
}

// ── main command ───────────────────────────────────────────────────────

export const main = defineCommand({
  meta: {
    name: "opc-agent",
    version: "2.0.0",
    description:
      "One-person company agent pipeline. 首参数为流水线命令 (create|creator|init|dev|ci|status)，否则视为自由 prompt。",
  },
  args: {
    command: {
      type: "positional",
      required: false,
      description: `Pipeline command (${PIPELINE_COMMANDS.join("|")}) or a free-form prompt`,
    },
    project: {
      type: "positional",
      required: false,
      description: "Project root path (pipeline commands)",
    },
    requirement: {
      type: "positional",
      required: false,
      description: 'Requirement text (create/init commands; 形如 "[id] 需求" 或 @file)',
    },
    stage: {
      type: "enum" as const,
      options: CREATOR_STAGES as unknown as string[],
      description:
        "creator 阶段：scan=列出待定问题；plan=落地 .claude/skills + CLAUDE.md 并调 claude plan 模式产出 .ai/plan.md；converge=归并已回答（- re:）并写 ADR；adr=只补写 ADR；codegen=据已验收的 .ai/plan.md 解析里程碑任务并建流水线（dev 阶段），随后用 dev 命令开始写码（缺省 scan）",
    },
    constraints: {
      type: "string",
      description:
        "硬性约束文档路径（相对项目根或 opc_agent 安装根；内置通用约束见 vendor/awesome_coding_skills/prompts/considerations-cn.md）",
      valueHint: "vendor/awesome_coding_skills/prompts/considerations-cn.md",
    },
    module: {
      type: "string",
      description:
        "多模块 init：<name>:<skill1,skill2>，分号 ; 分隔多个模块（citty 不支持重复 flag，单 flag 内以分号表达）。如 backend:lnmp-docker,lnmp-unittest;frontend:wx-native-builder。",
      valueHint: "backend:id1,id2;frontend:id3",
    },
    "docs-only": {
      type: "boolean",
      description:
        "init --docs-only：仅基于 .ai/project.json 重新派生约定文件（AGENTS/CLAUDE/CODEBUDDY/README），跳过昂贵 RAG 重摄取。用于文档防漂移。",
      default: false,
    },
    local: {
      type: "boolean",
      description:
        "本地模式：不依赖远程仓库。仅校验本地 git 仓库 + 本地主分支（master/main 均可，默认 master）；agent 在本地 feature/<id> 分支提交、由 ReviewerAgent 本地归并主分支，不 fetch/push 远程。默认仍要求 origin remote 并向远程推送自有分支。注意：DeveloperAgent 在任何模式下都不持有主分支写权限。",
      default: false,
    },
    task: {
      type: "string",
      description:
        "dev 阶段仅开发匹配的任务，其余保持原状。选择器（逗号/空格分隔多项，OR）：精确 id 如 M0-1；id 前缀如 M0- / M；状态关键字 TODO/ASSIGNED/DEVELOPING/DEV_ERROR/SELF_TESTED/PR_SUBMITTED/PR_REVIEWING/PR_REJECTED/PR_APPROVED/BLOCKED。不传则按 DAG 整批开发。pr-review 必须带 --task 指定待审任务。",
      valueHint: "M0-1 或 M0- 或 PR_SUBMITTED",
    },
    post: {
      type: "boolean",
      description:
        "pr-review：将审核结论（含问题清单）作为评论回写到 Gitee PR（需配置 OPC_GITEE_TOKEN）。默认 false（仅落盘本地镜像 .ai/pr-reviews/）。",
      default: false,
    },
    merge: {
      type: "boolean",
      description:
        "pr-review：审核通过后归并 PR 进主分支（写主分支，高风险）。默认 false。归并失败不影响审核结论。",
      default: false,
    },
    concurrency: {
      type: "string",
      description:
        "dev 阶段可用并行执行进程数 N（派发器据此计算本次派发名额 N - 存活进程数）。默认 1。",
      valueHint: "3",
    },
    interval: {
      type: "string",
      description: "supervise 轮询间隔秒数（默认 15）。",
      valueHint: "15",
    },
    once: {
      type: "boolean",
      description: "supervise 只巡检一次即退出（不进入循环），便于脚本化调用。",
      default: false,
    },
    model: {
      type: "string",
      alias: "m",
      description: "Model (default: $DEEPSEEK_MODEL)",
    },
    system: {
      type: "string",
      alias: "s",
      description: "Custom system prompt",
    },
    "max-turns": {
      type: "string",
      alias: "t",
      description: "Max agent turns",
      default: "10",
    },
    "permission-mode": {
      type: "enum" as const,
      options: PERMISSION_MODES as unknown as string[],
      alias: "p",
      description: "Tool permission mode",
      default: "default",
    },
    tool: {
      type: "string",
      description: "Comma-separated allowed tool names",
      valueHint: "Read,Edit,Bash",
    },
    cwd: {
      type: "string",
      description: "Working directory for the agent session",
    },
    quiet: {
      type: "boolean",
      alias: "q",
      description: "Print only the final result",
    },
    agent: {
      type: "boolean",
      description: "Enable built-in subagents (researcher, executor)",
      default: true,
    },
    "bare-cli": {
      type: "boolean",
      description: "Enable cli subagent (Bash calls Claude Code CLI) for heavy tasks",
      default: false,
    },
    "submit-only": {
      type: "boolean",
      description:
        "dev-worker 专用：跳过开发，直接对已存在的 feature/<id> 分支调 Gitee 提出 PR（SELF_TESTED → PR_SUBMITTED）。用于归正后补提 PR，不重跑开发。",
      default: false,
    },
    codex: {
      type: "boolean",
      description: "Enable codex subagent (Bash calls Codex CLI) for heavy tasks",
      default: false,
    },
  },
  async run({ args }) {
    const cmd = args.command;

    if (cmd && (PIPELINE_COMMANDS as readonly string[]).includes(cmd)) {
      await runPipelineCommand(cmd as PipelineCommand, args);
      return;
    }

    // Free-form prompt mode (backward compatible).
    if (!cmd) {
      console.error("缺少参数。用法: opc-agent <prompt>  或  opc-agent create|creator|init|dev|ci|status ...");
      process.exit(1);
    }
    await runPrompt({ ...args, prompt: cmd } as unknown as PromptArgs);
  },
});
