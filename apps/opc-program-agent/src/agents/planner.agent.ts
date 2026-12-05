/**
 * PlannerAgent — Phase 1: planning & estimation.
 *
 * Queries the RAG knowledge base, verifies key facts with tools,
 * identifies each independent requirement in the requirements batch,
 * writes a technical spec per requirement, builds the dependency DAG,
 * and estimates cost. One RequirementPlan = one dev task.
 *
 * Git 职责边界（ADR-007）：本阶段不触及 git；后续 dev/review 才在用户预置的
 * 远程仓库上按 `feature/<id>` 分支 + PR 流程推进。
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { BaseAgent } from "./base.agent.ts";
import { DEFAULT_AGENTS } from "../agent.ts";
import { buildDAG, type DAG } from "../core/dag-parser.ts";
import { StateManager, type Task, type TaskStatus } from "../core/state-manager.ts";
import { loadProjectConfigView, loadProjectContext, type ProjectConfig } from "../memory/project-config.ts";
import { queryMultiRag } from "../tools/rag.tool.ts";
import type { RAGSearchResult } from "../memory/rag-store.ts";
import { estimateTasks, type TokenEstimate } from "../utils/cost-estimator.ts";
import {
  PLANNER_SYSTEM_PROMPT,
  buildBatchPlanPrompt,
  buildCostEstimatePrompt,
} from "../prompts/planner.prompts.ts";
import { RERANK_SYSTEM_PROMPT, buildRerankPrompt } from "../prompts/rag.prompts.ts";
import { JSON_OUTPUT_INSTRUCTION } from "../prompts/system.prompts.ts";

/** 读取目标项目的设计文档（architecture.md / business/README.md），缺失返回 null。 */
function readDesignDoc(projectPath: string, relPath: string): string | undefined {
  const full = join(projectPath, relPath);
  if (!existsSync(full)) return undefined;
  try {
    return readFileSync(full, "utf-8").trim() || undefined;
  } catch {
    return undefined;
  }
}

/** 一个独立需求 = 一个开发单元（dev 阶段的一个 Task）。 */
export interface RequirementPlan {
  /** 唯一、易读的 id（slug，如 user-register）——状态追踪与依赖引用的键，硬性要求。 */
  id: string;
  title: string;
  description: string;
  technicalSpec: string;
  dependencies: string[]; // 依赖的其他 requirement id
}

export interface PlanResult {
  requirements: RequirementPlan[];
  dag: DAG;
  costEstimate: TokenEstimate;
  reasoning: string;
}

export interface RequirementPlanJSON {
  id?: string;
  title?: string;
  description?: string;
  technicalSpec?: string;
  dependencies?: string[];
}

/**
 * Requirement id 规整：输入硬性要求每条需求携带 `[id]` 标记（CLI 校验
 * 拦截，缺失即报错退出）；此处为防御层——
 * - 缺失/为空 id → 抛错（不自动生成，id 归输入所有）
 * - 非法字符（空格/大写/特殊符号）→ 清洗为小写字母数字连字符
 * - 重复 → 追加 -2/-3 后缀
 * 返回规整后的需求列表 + 新旧 id 映射（用于修正 dependencies 引用）。
 */
export function normalizeRequirementIds(
  raw: RequirementPlanJSON[],
): { requirements: RequirementPlan[]; mapping: Map<string, string> } {
  const clean = (id: string): string =>
    id.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);

  const mapping = new Map<string, string>();
  const used = new Set<string>();
  const requirements: RequirementPlan[] = [];

  raw.forEach((r, i) => {
    const rawId = r.id?.trim();
    if (!rawId) {
      throw new Error(
        `Requirement ${i + 1} ("${(r.title ?? r.description ?? "").slice(0, 40)}") has no id — ` +
          "the input must declare a [id] marker per requirement (see README「需求 id 格式约定」)",
      );
    }
    const base = clean(rawId);
    if (!base) {
      throw new Error(`Requirement ${i + 1} ("${rawId}") id has no valid slug characters`);
    }
    let id = base;
    for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
    used.add(id);
    if (rawId !== id) mapping.set(rawId, id);
    requirements.push({
      id,
      title: r.title ?? "",
      description: r.description ?? "",
      technicalSpec: r.technicalSpec ?? r.description ?? "",
      dependencies: r.dependencies ?? [],
    });
  });
  return { requirements, mapping };
}

interface CostEstimateJSON {
  tshirt?: string;
  tokens?: number;
  hours?: number;
  reason?: string;
}

export class PlannerAgent extends BaseAgent {
  constructor() {
    super("PlannerAgent");
  }

  async run(...args: unknown[]): Promise<PlanResult> {
    const projectPath = args[0] as string;
    const requirementsText = args[1] as string;
    if (!projectPath || !requirementsText) {
      throw new Error("PlannerAgent.run(projectPath, requirementsText) requires both arguments");
    }
    return this.planBatch(projectPath, requirementsText);
  }

  /** Plan a requirements batch: identify each independent requirement. */
  async planBatch(projectPath: string, requirementsText: string): Promise<PlanResult> {
    this.logger.info(`Planning batch: ${requirementsText.slice(0, 120)}${requirementsText.length > 120 ? "…" : ""}`);
    // 聚合根视图：多模块项目合并各模块 structureMap/约定，使规划者看到全栈上下文。
    // 项目配置是软依赖：create 路径（从零项目）此时尚无 .ai/project.json——
    // 它没有代码可摄取，规划依据只有用户填写的 architecture/business 文档。
    const config = loadProjectConfigView(projectPath);
    if (!config) {
      this.logger.warn(
        `未找到 .ai/project.json，按从零项目规划（依据 documents/ 设计文档）：${projectPath}`,
      );
    }

    // 1. RAG retrieval to ground the plan in the actual codebase
    //    （多模块项目：逐模块搜索，结果带 `模块名/` 前缀标记来源）。
    //    rerank：纯中文业务描述（"登录模块"）在关键词层得分打平时，
    //    用一次便宜 LLM 调用按语义精排，修复相关 chunk 沉底的问题。
    const ragResults = await queryMultiRag(
      projectPath, requirementsText, 8,
      (q, cands) => this.rerank(q, cands, projectPath),
    );
    const ragContext = ragResults
      .map(
        (r) =>
          `- [${r.score.toFixed(2)}] [${r.chunk.type}] ${r.chunk.filePath || "(架构)"} (${r.chunk.role}): ${r.chunk.summary}`,
      )
      .join("\n");

    // 2. Verify RAG results against reality (anti-hallucination).
    const verified = await this.verifyReality(projectPath, ragResults);

    // 3. Parse the requirements batch into individual RequirementPlans.
    const requirements = await this.parseRequirements(
      projectPath, requirementsText, ragContext, config, verified,
    );

    // 4. Build DAG over the requirement-level tasks (inter-requirement deps).
    const tasks = this.buildRequirementTasks(requirements);
    const dag = buildDAG(tasks);
    this.logger.info(`DAG: ${requirements.length} requirements, ${dag.edges.length} edges`);

    // 5. Cost estimate (LLM with heuristic fallback).
    let costEstimate = estimateTasks(requirements.map((r) => r.description));
    const llmEstimate = await this.estimateCost(projectPath, tasks, dag);
    if (llmEstimate) {
      costEstimate = {
        tshirt: (llmEstimate.tshirt as TokenEstimate["tshirt"]) ?? costEstimate.tshirt,
        tokens: llmEstimate.tokens ?? costEstimate.tokens,
        hours: llmEstimate.hours ?? costEstimate.hours,
        costUsd: costEstimate.costUsd,
      };
    }
    this.logger.info(
      `Estimate: ${costEstimate.tshirt} | ${costEstimate.tokens} tokens | ${costEstimate.hours}h`,
    );

    return { requirements, dag, costEstimate, reasoning: verified };
  }

  /** RequirementPlan[] -> Task[] (1:1; one dev task per requirement). */
  buildRequirementTasks(requirements: RequirementPlan[]): Task[] {
    const now = new Date().toISOString();
    return requirements.map((r) => ({
      id: r.id,
      description: r.title
        ? r.description
          ? `${r.title}：${r.description}`
          : r.title
        : r.description,
      technicalSpec: r.technicalSpec,
      dependencies: r.dependencies,
      status: "TODO" as TaskStatus,
      createdAt: now,
      updatedAt: now,
    }));
  }

  /**
   * LLM rerank：关键词候选 -> 语义重排。回调内按排名重打 score
   * （rank-based），使多模块合并排序（b.score - a.score）与
   * LLM 顺序一致，渲染出的 [score] 反映语义相关度。
   */
  private async rerank(
    query: string,
    candidates: RAGSearchResult[],
    projectPath: string,
  ): Promise<RAGSearchResult[]> {
    const res = await this.query({
      prompt: buildRerankPrompt(query, candidates),
      systemPrompt: RERANK_SYSTEM_PROMPT,
      allowedTools: [],
      maxTurns: 3,
      quiet: true,
      cwd: projectPath,
    });
    if (!res.ok) return candidates;
    const parsed = await this.parseJSON<{ ranking?: number[] }>(
      res.text,
      buildRerankPrompt(query, candidates),
      projectPath,
    );
    const n = candidates.length;
    const order =
      parsed?.ranking?.filter((i) => Number.isInteger(i) && i >= 0 && i < n) ??
      [];
    if (order.length === 0) return candidates;
    const picked = new Set(order);
    const reordered = [
      ...order.map((i) => candidates[i]),
      ...candidates.filter((_, i) => !picked.has(i)),
    ];
    // rank-based score：第一名 1.0，等差递减，最低 0.2。
    const step = n > 1 ? (1 - 0.2) / (n - 1) : 0;
    return reordered.map((r, i) => ({ ...r, score: +(1 - step * i).toFixed(3) }));
  }

  private async verifyReality(
    projectPath: string,
    ragResults: Awaited<ReturnType<typeof queryMultiRag>>,
  ): Promise<string> {
    // For each top result, confirm the file exists — if it doesn't,
    // fall back to direct exploration so the plan isn't built on ghosts.
    // 多模块结果 filePath 带 `模块名/` 前缀：映射回该模块的真实路径再检查。
    const config = loadProjectConfigView(projectPath);
    const resolvePath = (filePath: string): string => {
      const modName = filePath.split("/")[0];
      const mod = config?.modules?.find((m) => m.name === modName);
      if (mod) {
        const base = mod.path.startsWith("/") ? mod.path : join(projectPath, mod.path);
        return join(base, filePath.slice(modName.length + 1));
      }
      return join(projectPath, filePath); // legacy 单模块：原样
    };
    const missing = ragResults.filter(
      (r) => !existsSync(resolvePath(r.chunk.filePath)),
    );
    if (missing.length === 0) {
      return "RAG 结果已验证，指向的文件均存在。";
    }
    this.logger.warn(
      `${missing.length} RAG result(s) point to missing files: ${missing.map((m) => m.chunk.filePath).join(", ")}`,
    );
    return `注意：部分 RAG 结果指向不存在的文件（${missing.map((m) => m.chunk.filePath).join(", ")}），规划时请以实际代码为准。`;
  }

  private async parseRequirements(
    projectPath: string,
    requirementsText: string,
    ragContext: string,
    config: ProjectConfig | null,
    verified: string,
  ): Promise<RequirementPlan[]> {
    // 设计简报：用户按模板填写的架构与业务文档，作为 plan 的"为什么/做什么"
    // 依据（RAG + project.json 是代码事实源，这两份补设计意图）。
    const architectureDoc = readDesignDoc(projectPath, join("documents", "architecture.md"));
    const businessDoc = readDesignDoc(projectPath, join("documents", "business", "README.md"));
    const prompt = buildBatchPlanPrompt(
      requirementsText,
      ragContext,
      config
        ? JSON.stringify(config, null, 2)
        : "（未合规化：无 .ai/project.json，无既有代码，按全新项目规划）",
      loadProjectContext(projectPath) ?? undefined,
      architectureDoc,
      businessDoc,
    );
    const res = await this.query({
      prompt: `${prompt}\n\n${JSON_OUTPUT_INSTRUCTION}`,
      systemPrompt: PLANNER_SYSTEM_PROMPT + `\n${verified}`,
      allowedTools: ["Read", "Grep", "Glob"],
      agents: {
        researcher: DEFAULT_AGENTS.researcher,
      },
      maxTurns: 15,
      cwd: projectPath, // 工具调用（Read/Grep/Glob）必须落在目标项目内
    });
    if (!res.ok) {
      throw new Error(`Batch planning failed: ${res.errors.join("; ")}`);
    }

    const parsed = await this.parseJSON<{ requirements?: RequirementPlanJSON[] }>(
      res.text,
      prompt,
    );
    const raw = parsed?.requirements ?? [];
    if (raw.length === 0) {
      throw new Error("Planner returned no requirements");
    }

    // 硬性规整 id（唯一、易读 slug）；dependencies 随映射修正，
    // 悬空引用（指向不存在的 id）与自依赖丢弃。
    const { requirements, mapping } = normalizeRequirementIds(raw);
    const ids = new Set(requirements.map((r) => r.id));
    for (const r of requirements) {
      r.dependencies = r.dependencies
        .map((d) => mapping.get(d) ?? d)
        .filter((d) => d !== r.id && ids.has(d));
    }
    this.logger.info(
      `Parsed ${requirements.length} requirements: ${requirements.map((r) => r.id).join(", ")}`,
    );
    return requirements;
  }

  private async estimateCost(
    projectPath: string,
    tasks: Task[],
    dag: DAG,
  ): Promise<CostEstimateJSON | null> {
    const tasksText = tasks
      .map((t) => `- ${t.id}: ${t.description}`)
      .join("\n");
    const dagText = dag.edges.map(([f, t]) => `${f} -> ${t}`).join("\n");
    const prompt = buildCostEstimatePrompt(tasksText, dagText);

    const res = await this.query({
      prompt: `${prompt}\n\n${JSON_OUTPUT_INSTRUCTION}`,
      systemPrompt: "你是软件成本估算专家。",
      allowedTools: [],
      maxTurns: 5,
      quiet: true,
      cwd: projectPath,
    });
    if (!res.ok) return null;
    return this.parseJSON<CostEstimateJSON>(res.text, prompt);
  }
}
