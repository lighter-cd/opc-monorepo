/**
 * Read/write `.ai/project.json` — the project-level configuration
 * produced by InitializerAgent, consumed by all other agents.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** 多模块清单条目：一个子模块（如 backend/、frontend/）及其注入的技能。 */
export interface ModuleManifest {
  name: string; // "backend"
  path: string; // 相对聚合根，如 "backend"
  skillIds: string[]; // 该模块 init 时注入的技能
}

export interface ProjectConfig {
  projectName: string;
  basePath: string;
  activeSkillId?: string; // 兼容别名：合并后技能组的首技能
  /** 并列技能引用（无主次），init 时写入，后续 Agent 以此了解技能全集。 */
  skillIds?: string[];
  /** 多模块清单（聚合根 .ai/project.json 特有）；缺失 = legacy 单模块。 */
  modules?: ModuleManifest[];
  status: "initialized" | "ready_for_maintenance" | "error";
  /** Role name -> actual relative path. E.g. { routes: "src/routes.php" }. */
  structureMap: Record<string, string>;
  customConventions: string;
  ragVersion: string;
  initializedAt: string;
  updatedAt: string;
  /** 项目类型标识（optional），null/undefined = legacy 单栈。 */
  projectType?: "single" | "fullstack";
  /** 硬性约束文档路径（相对项目根），init 时从 --constraints 传入，各 Agent 自行读取。 */
  constraintsPath?: string;
}

export const AI_DIR = ".ai";

export function projectConfigPath(projectPath: string): string {
  return join(projectPath, AI_DIR, "project.json");
}

export function ragDirPath(projectPath: string): string {
  return join(projectPath, AI_DIR, "rag");
}

export function skillsDirPath(projectPath: string): string {
  return join(projectPath, AI_DIR, "skills");
}

export function pipelinesDirPath(projectPath: string): string {
  return join(projectPath, AI_DIR, "pipelines");
}

export function loadProjectConfig(projectPath: string): ProjectConfig | null {
  const file = projectConfigPath(projectPath);
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, "utf-8")) as ProjectConfig;
  } catch {
    return null;
  }
}

export function saveProjectConfig(
  projectPath: string,
  config: ProjectConfig,
): void {
  const file = projectConfigPath(projectPath);
  mkdirSync(join(projectPath, AI_DIR), { recursive: true });
  config.updatedAt = new Date().toISOString();
  writeFileSync(file, JSON.stringify(config, null, 2));
}

export function isProjectInitialized(projectPath: string): boolean {
  return loadProjectConfig(projectPath) !== null;
}

/**
 * 读取 .ai/project_context.md 全文（架构叙事，init synthesize 阶段生成）。
 * 聚合根项目（modules）：追加各模块的 context 段落，与 loadProjectConfigView
 * 的合并思路一致。返回 null 表示不存在（未初始化或旧项目）。
 */
export function loadProjectContext(projectPath: string): string | null {
  const root = loadProjectConfig(projectPath);
  const sections: string[] = [];
  const readContext = (p: string): string | null => {
    const file = join(p, AI_DIR, "project_context.md");
    if (!existsSync(file)) return null;
    try {
      return readFileSync(file, "utf-8");
    } catch {
      return null;
    }
  };
  const rootCtx = readContext(projectPath);
  if (!rootCtx) return null;
  sections.push(rootCtx);
  for (const mod of root?.modules ?? []) {
    const ctx = readContext(join(projectPath, mod.path));
    if (ctx) sections.push(`# 模块 ${mod.name}（${mod.path}/）\n\n${ctx}`);
  }
  return sections.join("\n\n---\n\n");
}

/** 聚合根所有模块的 RAG 目录列表；legacy 单模块返回自身 RAG 目录。 */
export function allModuleRagDirs(projectPath: string): string[] {
  const config = loadProjectConfig(projectPath);
  if (!config?.modules?.length) return [ragDirPath(projectPath)];
  return config.modules.map((m) => ragDirPath(join(projectPath, m.path)));
}

/**
 * 聚合根 config 视图：多模块项目在 dev/review 注入 LLM 时使用。
 * 聚合 config 自身的 structureMap 为空（代码在模块内），直接注入会让 LLM
 * 看不到前后端结构映射与业务约定。此函数合并各模块 config：
 *   - structureMap：role key 加 `模块名:` 前缀（防重名），路径加 `模块路径/` 前缀
 *     （相对聚合根，LLM 在聚合根 cwd 下可直接 Read）
 *   - customConventions：按模块分节拼接
 * legacy 单模块（无 modules）原样返回。
 */
export function loadProjectConfigView(projectPath: string): ProjectConfig | null {
  const root = loadProjectConfig(projectPath);
  if (!root || !root.modules?.length) return root;
  const merged: ProjectConfig = { ...root, structureMap: {}, customConventions: "" };
  const sections: string[] = [];
  for (const mod of root.modules) {
    const modCfg = loadProjectConfig(join(projectPath, mod.path));
    if (!modCfg) continue;
    for (const [role, p] of Object.entries(modCfg.structureMap)) {
      merged.structureMap[`${mod.name}:${role}`] = `${mod.path}/${p}`;
    }
    const conv = (modCfg.customConventions ?? "").trim();
    sections.push(
      conv
        ? `## 模块 ${mod.name}（${mod.path}/）\n${conv}`
        : `## 模块 ${mod.name}（${mod.path}/）\n（无额外约定）`,
    );
  }
  merged.customConventions = `（聚合根：以下按模块合并自各模块 .ai/project.json）\n${sections.join("\n\n")}`;
  return merged;
}
