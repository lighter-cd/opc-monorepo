/**
 * CIOperatorAgent — Phase 3: build, integration test, RAG update.
 *
 * On success: docker image + incremental RAG update of changed files.
 * On failure: generates a bug-fix task and reports it (the orchestrator
 * inserts it at the head of the task list and loops back to Phase 2).
 *
 * Git 职责边界（ADR-007）：本阶段从 main（通常即 origin/main）构建，不写 git；
 * 仓库与 main 由用户预先准备好。
 */

import { BaseAgent } from "./base.agent.ts";
import { DEFAULT_AGENTS } from "../agent.ts";
import { SkillManager, type Skill } from "../core/skill-manager.ts";
import type { Task } from "../core/state-manager.ts";
import { loadProjectConfig, ragDirPath, type ProjectConfig } from "../memory/project-config.ts";
import { dockerBuild, dockerRun } from "../tools/docker.tool.ts";
import { gitChangedFiles, resolveMainBranch } from "../tools/git.tool.ts";
import { runCommand, type CmdResult } from "../tools/terminal.tool.ts";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { InitializerAgent } from "./initializer.agent.ts";
import { loadAiignore } from "../utils/aiignore.ts";
import { buildBugFixTaskPrompt } from "../prompts/ci-operator.prompts.ts";
import { JSON_OUTPUT_INSTRUCTION } from "../prompts/system.prompts.ts";

export interface CIResult {
  ok: boolean;
  dockerImage?: string;
  testOutput: string;
  ragUpdated: boolean;
  bugFixTask?: Task;
}

interface BugFixJSON {
  description?: string;
  technicalSpec?: string;
  dependencies?: string[];
}

export class CIOperatorAgent extends BaseAgent {
  constructor() {
    super("CIOperatorAgent");
  }

  async run(...args: unknown[]): Promise<CIResult> {
    const projectPath = args[0] as string;
    if (!projectPath) {
      throw new Error("CIOperatorAgent.run(projectPath) requires the project path");
    }
    return this.buildAndTest(projectPath);
  }

  async buildAndTest(projectPath: string): Promise<CIResult> {
    const config = loadProjectConfig(projectPath);
    if (!config) {
      return {
        ok: false,
        testOutput: "项目未初始化（缺少 .ai/project.json）",
        ragUpdated: false,
      };
    }
    this.logger.info(`CI build for ${config.projectName}`);

    // 多模块项目（聚合根）：逐模块测试编排，任一模块失败整体失败。
    if (config.modules?.length) {
      return this.buildAndTestMulti(projectPath, config);
    }

    // 解析 Docker 构建上下文：采用前后端分离（considerations-cn.md §8）的项目
    // 把 Dockerfile / compose 统一放在 backend/；优先用 `docker compose build`
    // 构建（构建上下文根存在 compose 文件时），否则回退到根目录裸 Dockerfile。
    const backendDir = join(projectPath, "backend");
    const buildDir =
      existsSync(backendDir) &&
      (existsSync(join(backendDir, "docker")) || existsSync(join(backendDir, "docker-compose.yml")))
        ? backendDir
        : projectPath;
    const composeFile = join(buildDir, "docker-compose.yml");

    if (existsSync(composeFile)) {
      const build = runCommand(`docker compose -f ${composeFile} build`, buildDir, 600_000);
      if (!build.ok) {
        this.logger.warn(`docker compose build failed: ${build.error}`);
        return this.onFailure(projectPath, config, build);
      }
      // 集成测试：启动 compose 的 test 服务（单元/接口测试，镜像内 mock 依赖，
      // 用 --no-deps 避免顺带拉起 mysql——与 run_tests.sh 的阶段 1 契约一致）。
      const test = runCommand(
        `docker compose -f ${composeFile} --profile test run --rm --no-deps test`,
        buildDir,
        300_000,
      );
      if (!test.ok) {
        return this.onFailure(projectPath, config, {
          ok: false,
          output: test.output,
          error: test.error,
        });
      }
      const changed = gitChangedFiles(projectPath, resolveMainBranch(projectPath), "HEAD");
      await this.incrementalRagUpdate(projectPath, config, changed);
      return {
        ok: true,
        dockerImage: "(compose)",
        testOutput: "集成测试通过（compose test 服务），镜像已构建。",
        ragUpdated: true,
      };
    }

    // 1. Build docker image (裸 Dockerfile 在构建上下文根).
    const image = `${config.projectName.toLowerCase().replace(/[^a-z0-9_-]/g, "-")}:latest`;
    const build = dockerBuild(buildDir, image);
    if (!build.ok) {
      this.logger.warn(`docker build failed: ${build.error}`);
      return this.onFailure(projectPath, config, build);
    }

    // 2. Run container + smoke/integration checks.
    const testOutput = await this.runIntegrationTests(projectPath, config, image);
    if (testOutput !== null) {
      return this.onFailure(projectPath, config, { ok: false, output: "", error: testOutput });
    }

    // 3. Success: incremental RAG update for changed files.
    const changed = gitChangedFiles(projectPath, "main", "HEAD");
    await this.incrementalRagUpdate(projectPath, config, changed);

    return {
      ok: true,
      dockerImage: image,
      testOutput: "集成测试通过，Docker 镜像已构建。",
      ragUpdated: true,
    };
  }

  /**
   * 多模块 CI 编排：按 modules[] 逐模块测试——
   *   模块内有 Dockerfile → docker 构建 + 容器冒烟；
   *   否则 npm test --if-present；PHP 项目（composer.json）兜底 composer/phpunit。
   * 任一模块失败即整体失败（不更新 RAG）；全部通过后变更文件按路径前缀
   * 分发到所属模块的 RAG store 增量更新。
   */
  private async buildAndTestMulti(
    projectPath: string,
    config: ProjectConfig,
  ): Promise<CIResult> {
    const failures: string[] = [];
    const passes: string[] = [];

    for (const mod of config.modules ?? []) {
      const modPath = join(projectPath, mod.path);
      const modCfg = loadProjectConfig(modPath);
      if (!modCfg) {
        failures.push(`${mod.name}: 未初始化（缺 ${mod.path}/.ai/project.json）`);
        continue;
      }
      let output = "";
      let ok = true;
      const dockerfile = join(modPath, "Dockerfile");
      if (existsSync(dockerfile)) {
        this.logger.info(`module ${mod.name}: docker build + smoke`);
        const image = `${mod.name}:latest`;
        const build = dockerBuild(modPath, image);
        if (!build.ok) {
          ok = false;
          output = build.error ?? "";
        } else {
          const smoke = dockerRun(image, { args: ["--help"] });
          if (!smoke.ok) {
            const suite = runCommand("npm test --if-present", modPath, 180_000);
            if (!suite.ok) {
              ok = false;
              output = `容器冒烟失败: ${smoke.error}\n测试套件失败: ${suite.error}`;
            }
          }
        }
      } else if (existsSync(join(modPath, "package.json"))) {
        const suite = runCommand("npm test --if-present", modPath, 180_000);
        ok = suite.ok;
        output = suite.error ?? "";
      } else if (existsSync(join(modPath, "composer.json"))) {
        // PHP 项目：composer 测试脚本（--if-present 缺失时退出 0），phpunit 兜底。
        const suite = runCommand(
          "composer test --if-present 2>/dev/null || vendor/bin/phpunit --no-coverage",
          modPath,
          180_000,
        );
        ok = suite.ok;
        output = suite.error ?? "";
      } else {
        this.logger.warn(`module ${mod.name}: 无 Dockerfile/package.json/composer.json，跳过测试`);
        passes.push(`${mod.name}: PASS (跳过，无测试入口)`);
        continue;
      }
      if (ok) {
        passes.push(`${mod.name}: PASS${output ? ` (${output.slice(0, 120)})` : ""}`);
      } else {
        failures.push(`${mod.name}: ${output}`);
      }
    }

    if (failures.length > 0) {
      const summary = failures.join("\n");
      this.logger.error(`CI failed: ${summary}`);
      const bugFixTask = await this.generateBugFixTask(projectPath, config, {
        ok: false,
        output: "",
        error: summary,
      });
      return {
        ok: false,
        testOutput: summary,
        bugFixTask,
        ragUpdated: false,
      };
    }

    // 全部通过：变更文件按模块分发增量更新 RAG。
    const changed = gitChangedFiles(projectPath, "main", "HEAD");
    await this.incrementalRagUpdate(projectPath, config, changed);
    return {
      ok: true,
      dockerImage: "(multi-module)",
      testOutput: passes.join("\n"),
      ragUpdated: true,
    };
  }

  /** Run container checks; returns error text on failure, null on success. */
  private async runIntegrationTests(
    projectPath: string,
    config: ProjectConfig,
    image: string,
  ): Promise<string | null> {
    const result = dockerRun(image, {
      args: ["--help"],
    });
    if (result.ok) {
      this.logger.info("container smoke check passed");
      return null;
    }
    // If a --help smoke test isn't applicable, try running the test suite.
    const suite = runCommand("npm test --if-present", projectPath, 180_000);
    if (suite.ok) return null;
    return `容器冒烟测试失败: ${result.error}\n测试套件失败: ${suite.error}`;
  }

  private async onFailure(
    projectPath: string,
    config: ProjectConfig,
    failure: CmdResult,
  ): Promise<CIResult> {
    this.logger.error(`CI failed: ${failure.error ?? failure.output}`);
    const bugFixTask = await this.generateBugFixTask(projectPath, config, failure);
    return {
      ok: false,
      testOutput: `${failure.error ?? failure.output}\n\n${failure.output}`,
      ragUpdated: false,
      bugFixTask,
    };
  }

  private async generateBugFixTask(
    projectPath: string,
    config: ProjectConfig,
    failure: CmdResult,
  ): Promise<Task | undefined> {
    const prompt = buildBugFixTaskPrompt(
      `${failure.error}\n${failure.output}`,
      JSON.stringify(config, null, 2),
    );
    const res = await this.query({
      prompt: `${prompt}\n\n${JSON_OUTPUT_INSTRUCTION}`,
      systemPrompt: "你是 CI 运维 Agent。",
      allowedTools: ["Read", "Grep"],
      agents: {
        researcher: DEFAULT_AGENTS.researcher,
      },
      maxTurns: 8,
      cwd: projectPath,
      quiet: true,
    });
    if (!res.ok) return undefined;
    const parsed = await this.parseJSON<BugFixJSON>(res.text, prompt);
    if (!parsed) return undefined;

    const now = new Date().toISOString();
    return {
      id: `bugfix-${Date.now().toString(36)}`,
      description: parsed.description ?? "CI 失败修复",
      technicalSpec: parsed.technicalSpec ?? "修复 CI 集成测试失败的问题",
      dependencies: [],
      status: "TODO",
      createdAt: now,
      updatedAt: now,
    };
  }

  /** Re-ingest changed files into RAG (initial full ingest was InitializerAgent). */
  private async incrementalRagUpdate(
    projectPath: string,
    config: ProjectConfig,
    changedFiles: string[],
  ): Promise<void> {
    // 多模块项目：变更文件按路径前缀分发到所属模块的 RAG store。
    if (config.modules?.length) {
      let updated = 0;
      for (const filePath of changedFiles) {
        const mod = config.modules.find((m) => filePath.startsWith(`${m.path}/`));
        if (!mod) continue; // 聚合根层文件（README 等）：无模块归属，跳过
        const modPath = join(projectPath, mod.path);
        const modCfg = loadProjectConfig(modPath);
        if (!modCfg) continue;
        const rel = filePath.slice(mod.path.length + 1);
        updated += await this.reingestOne(modPath, modCfg, rel);
      }
      this.logger.info(`incremental RAG update: ${updated} files re-ingested across modules`);
      return;
    }

    let updated = 0;
    for (const filePath of changedFiles) {
      updated += await this.reingestOne(projectPath, config, filePath);
    }
    this.logger.info(`incremental RAG update: ${updated} files re-ingested`);
  }

  /**
   * Re-ingest one changed file via the shared parser-driven ingest
   * (InitializerAgent.ingestFiles with onlyFiles — same role 归属、PHP
   * 批量解析、docblock 直取/LLM 补摘要逻辑，单文件定向）。
   * SkillManager 仅用于取合并后的 skill 定义（规范约束），
   * RAG chunk 不再标注 skillId。
   */
  private async reingestOne(
    basePath: string,
    cfg: ProjectConfig,
    filePath: string,
  ): Promise<number> {
    // 只处理结构映射内的文件（lock 文件等 skip）。
    const isMapped = Object.values(cfg.structureMap).some(
      (p) => filePath.startsWith(p.replace(/\/+$/, "")) || filePath === p,
    );
    if (!isMapped) return 0;

    const manager = new SkillManager();
    const loaded = (cfg.skillIds ?? [])
      .map((id) => {
        try {
          return manager.loadSkill(basePath, id);
        } catch {
          return null;
        }
      })
      .filter((s): s is Skill => s !== null);
    if (loaded.length === 0) {
      this.logger.warn(`reingest skip ${filePath}: 技能加载失败（skillIds 不可用）`);
      return 0;
    }
    const { skill } = manager.mergeSkills(loaded);

    const initializer = new InitializerAgent();
    const summaries = await initializer.ingestFiles(
      basePath, skill, cfg.structureMap, loadAiignore(basePath), true, new Set([filePath]),
    );
    return summaries.length > 0 ? 1 : 0;
  }
}
