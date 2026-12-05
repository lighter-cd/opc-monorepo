/**
 * Skill package loading — 兼容 Claude skills 规范 (SKILL.md 目录格式).
 *
 * 一个 skill 是包含 SKILL.md 的目录，frontmatter 为 YAML：
 *   ---
 *   name: typescript-node
 *   description: Node.js + TypeScript CLI 项目规范
 *   structureRules: { src: src, entry: src/index.ts }   # 流水线扩展（可选）
 *   fileRolePrompts: { "src/index.ts": "入口文件…" }      # 流水线扩展（可选）
 *   ingestPriority: [entry, cli, src]                   # 流水线扩展（可选）
 *   ---
 *   # 约定 (conventions)
 *   - TypeScript: module nodenext, strict, erasableSyntaxOnly
 *
 * 目标项目通过 `.ai/skills.json` 清单（manifest）把技能查找指向真正的
 * 技能定义目录，无需在 .ai/skills 下建立副本：
 *   { "skillDirs": [".claude/skills", "~/.claude/skills", "/team/shared-skills"] }
 * skillDirs 支持绝对路径、`~` 前缀、相对路径（相对项目根）。
 *
 * 解析顺序（loadSkill）：
 *   1. manifest 的 skillDirs:      <dir>/<id>/SKILL.md
 *   2. 默认搜索链（无需清单）:      <project>/.claude/skills, <project>/.ai/skills,
 *                                ~/.claude/skills, ~/.opc-agent/skills
 *   3. 旧格式兼容:                 上述目录中的 <id>.json（旧自定义 schema）
 */

import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  readdirSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, isAbsolute, resolve } from "node:path";
import { parse as parseYaml } from "yaml";
import { skillsDirPath } from "../memory/project-config.ts";
import { getConfig } from "../config.ts";
import { safeReadJSON } from "../tools/file.tool.ts";

export interface Skill {
  id: string;
  name: string;
  description: string;
  /** Role name -> expected path pattern. E.g. { routes: "src/routes.php" }. */
  structureRules: Record<string, string>;
  /** Path pattern -> role prompt used during ingestion. */
  fileRolePrompts: Record<string, string>;
  /** Global conventions, e.g. ["Use Cycle ORM entities under src/Database/Entity"]. */
  conventions: string[];
  /** Priority order for ingestion: roles processed first. */
  ingestPriority: string[];
  /**
   * Paths excluded from content ingestion (静态资源等与业务逻辑无关的目录，
   * 探索只到文件名存在性层面)。单段名（如 "static"）匹配任意层级的同名目录，
   * 多段路径按 exact / 目录前缀匹配。
   */
  excludePaths: string[];
  /** Absolute path to the SKILL.md (or legacy .json) file. */
  sourcePath: string;
}

interface SkillManifest {
  /** Directories to scan for skill definitions, searched in order. */
  skillDirs?: string[];
}

export interface MergedSkill {
  skill: Skill;
  /** Owning skill id of a file's role prompt (provenance for chunk tagging). */
  roleSource: (filePath: string) => string;
}

export class SkillManager {
  /**
   * Resolve a skill; throws if not found anywhere.
   * 1. manifest skillDirs -> <dir>/<id>/SKILL.md
   * 2. default chain      -> <project>/.claude/skills, <project>/.ai/skills,
   *                          ~/.claude/skills, ~/.opc-agent/skills
   * 3. legacy             -> <id>.json in the same directories
   */
  loadSkill(projectPath: string, skillId: string): Skill {
    const dirs = this.searchDirs(projectPath);
    for (const dir of dirs) {
      const md = join(dir, skillId, "SKILL.md");
      if (existsSync(md)) return parseSkillMd(md, skillId);
    }
    for (const dir of dirs) {
      const legacy = join(dir, `${skillId}.json`);
      const skill = safeReadJSON<Skill>(legacy);
      if (skill && skill.id) {
        return { ...skill, sourcePath: legacy };
      }
    }
    throw new Error(
      `Skill "${skillId}" not found. Looked in:\n${dirs.map((d) => join(d, skillId)).join("\n")}\n` +
        "定义 SKILL.md 技能或通过 <project>/.ai/skills.json 的 skillDirs 指向技能目录。",
    );
  }

  /** All skill ids visible to the project (manifest dirs + default chain). */
  listSkills(projectPath: string): string[] {
    const ids: string[] = [];
    for (const dir of this.searchDirs(projectPath)) {
      if (!existsSync(dir)) continue;
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory() && existsSync(join(dir, entry.name, "SKILL.md"))) {
          ids.push(entry.name);
        } else if (entry.isFile() && entry.name.endsWith(".json")) {
          ids.push(entry.name.replace(/\.json$/, ""));
        }
      }
    }
    return [...new Set(ids)];
  }

  /** Create a SKILL.md skill in the user-level skills directory. */
  createSkill(projectPath: string, skill: Skill): void {
    const dir = join(getConfig().stateDir, "skills", skill.id);
    mkdirSync(dir, { recursive: true });
    const body = skill.conventions.length
      ? skill.conventions.map((c) => `- ${c}`).join("\n")
      : "";
    const fm: Record<string, unknown> = {
      name: skill.name,
      description: skill.description,
    };
    if (Object.keys(skill.structureRules).length) fm.structureRules = skill.structureRules;
    if (Object.keys(skill.fileRolePrompts).length) fm.fileRolePrompts = skill.fileRolePrompts;
    if (skill.ingestPriority.length) fm.ingestPriority = skill.ingestPriority;
    if (skill.excludePaths.length) fm.excludePaths = skill.excludePaths;
    const md = `---\n${yamlStringify(fm)}\n---\n# 约定\n${body}\n`;
    writeFileSync(join(dir, "SKILL.md"), md);
  }

  /**
   * Resolve the role prompt for a given file path.
   * 1. Exact path match against fileRolePrompts.
   * 2. Directory-prefix match (e.g. "src/Database/Entity/*" -> entity prompt).
   * 3. Directory-suffix match (e.g. "src/Service/*" hits "src/app/Service/X.php").
   *    Highest specificity wins (see matchPatternScore).
   * 4. Fall back to a generic prompt.
   */
  getFileRolePrompt(skill: Skill, filePath: string): string {
    let best: { score: number; prompt: string } | null = null;
    for (const [pattern, prompt] of Object.entries(skill.fileRolePrompts)) {
      const score = SkillManager.matchPatternScore(pattern, filePath);
      if (score !== null && (best === null || score > best.score)) {
        best = { score, prompt };
      }
    }
    return best?.prompt ?? "这是一个普通源代码文件（不在任何技能声明的路径模式内）。";
  }

  /**
   * pattern 对 filePath 的匹配得分（null = 不匹配），得分高者胜：
   *   - 精确文件 pattern（无 `/*`）→ 仅完全相等命中，得分 = 段数 + 1000
   *   - 目录 pattern（`dir/*`）：
   *       · 目录前缀命中（filePath 以 `dir/` 开头）→ 得分 = 段数
   *       · 目录 suffix 命中（dir 末段是 filePath 的完整目录段，如
   *         `src/Service/*` 命中 `src/app/Service/AuthService.php`）→ 得分 = 段数 + 1
   * suffix 比前缀多 1：更特化的目录段（slimframework-4 `src/Service/*`）
   * 压过宽泛前缀（lnmp-docker `src/*`），与 matchStructure 的 dirSuffix 先例一致；
   * 同分取先遍历到的（对象插入序 = 技能声明序）。
   */
  private static matchPatternScore(pattern: string, filePath: string): number | null {
    const norm = pattern.replace(/^\/+/, "").replace(/\/+$/, "");
    if (!norm) return null;
    const isDirPattern = norm.endsWith("/*");
    if (!isDirPattern) {
      return norm === filePath ? norm.split("/").length + 1000 : null;
    }
    const dir = norm.slice(0, -2); // "src/Service"
    const depth = dir.split("/").length;
    if (filePath.startsWith(dir + "/")) return depth;
    const tail = dir.split("/").pop()!;
    if (filePath.split("/").includes(tail)) return depth + 1;
    return null;
  }

  /**
   * Merge multiple skills into one — all references are EQUAL, no primary.
   *  - structureRules / fileRolePrompts: union; duplicate keys → later skill wins
   *    (deterministic rule, not a priority statement).
   *  - conventions / ingestPriority: deduped union, declared order preserved.
   * roleSource() resolves which skill owns the role prompt of a file
   * (same matching as getFileRolePrompt); unmatched files are neutral "other"
   * (never the first skill — a fallback would fabricate provenance).
   */
  mergeSkills(skills: Skill[]): MergedSkill {
    if (skills.length === 0) {
      throw new Error("mergeSkills requires at least one skill");
    }
    const structureRules: Record<string, string> = {};
    const fileRolePrompts: Record<string, string> = {};
    const promptSources: Record<string, string> = {};
    const conventions: string[] = [];
    const ingestPriority: string[] = [];
    const excludePaths: string[] = [];
    const seenConvs = new Set<string>();
    const seenRoles = new Set<string>();
    const seenExcludes = new Set<string>();

    for (const s of skills) {
      Object.assign(structureRules, s.structureRules);
      for (const [pattern, prompt] of Object.entries(s.fileRolePrompts)) {
        fileRolePrompts[pattern] = prompt;
        promptSources[pattern] = s.id;
      }
      for (const c of s.conventions) {
        if (!seenConvs.has(c)) {
          seenConvs.add(c);
          conventions.push(c);
        }
      }
      for (const r of s.ingestPriority) {
        if (!seenRoles.has(r)) {
          seenRoles.add(r);
          ingestPriority.push(r);
        }
      }
      for (const p of s.excludePaths) {
        if (!seenExcludes.has(p)) {
          seenExcludes.add(p);
          excludePaths.push(p);
        }
      }
    }

    const first = skills[0];
    const skill: Skill = {
      id: first.id,
      name: first.name,
      description: first.description,
      structureRules,
      fileRolePrompts,
      conventions,
      ingestPriority,
      excludePaths,
      sourcePath: first.sourcePath,
    };

    const roleSource = (filePath: string): string => {
      let best: { score: number; skillId: string } | null = null;
      for (const [pattern, sourceId] of Object.entries(promptSources)) {
        const score = SkillManager.matchPatternScore(pattern, filePath);
        if (score !== null && (best === null || score > best.score)) {
          best = { score, skillId: sourceId };
        }
      }
      // 未命中任何 pattern（others 桶等）：中性 "other"——回退首技能会伪造归属
      // （如 lnmp-docker 独占 123 个 chunk），skillId 是 provenance 不是兜底标签。
      return best?.skillId ?? "other";
    };
    return { skill, roleSource };
  }

  /** Files listed in structureRules, in ingest priority order. */
  prioritizeFiles(
    skill: Skill,
    structureMap: Record<string, string>,
  ): Array<{ role: string; path: string }> {
    const priority = new Map(
      skill.ingestPriority.map((role, idx) => [role, idx]),
    );
    return Object.entries(structureMap)
      .filter(([role, path]) => role !== "others" && path)
      .map(([role, path]) => ({ role, path }))
      .sort(
        (a, b) =>
          (priority.get(a.role) ?? 99) - (priority.get(b.role) ?? 99),
      );
  }

  /**
   * Ordered skill search directories:
   *   manifest skillDirs (resolved) -> default chain.
   */
  private searchDirs(projectPath: string): string[] {
    const dirs: string[] = [];
    for (const dir of this.manifestSkillDirs(projectPath)) {
      dirs.push(resolveSkillDir(dir, projectPath));
    }
    dirs.push(
      join(projectPath, ".claude", "skills"),
      skillsDirPath(projectPath), // <project>/.ai/skills（旧副本位置，兼容）
      join(homedir(), ".claude", "skills"),
      join(getConfig().stateDir, "skills"), // ~/.opc-agent/skills（旧位置，兼容）
    );
    return dirs;
  }

  /** skillDirs from <project>/.ai/skills.json (manifest), if present. */
  private manifestSkillDirs(projectPath: string): string[] {
    const manifest = safeReadJSON<SkillManifest>(
      join(projectPath, ".ai", "skills.json"),
    );
    return manifest?.skillDirs ?? [];
  }
}

/** `~` -> homedir; relative -> resolved against project root. */
function resolveSkillDir(dir: string, projectPath: string): string {
  if (dir === "~" || dir.startsWith("~/")) {
    return join(homedir(), dir.slice(2));
  }
  if (isAbsolute(dir)) return dir;
  return resolve(projectPath, dir);
}

/** Parse a SKILL.md file into a Skill (frontmatter + body conventions). */
function parseSkillMd(mdPath: string, fallbackId: string): Skill {
  const text = readFileSync(mdPath, "utf-8");

  // Split frontmatter: leading `---` block.
  let frontmatter = "";
  let body = text;
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (m) {
    frontmatter = m[1];
    body = text.slice(m[0].length);
  }

  let fm: Record<string, unknown> = {};
  if (frontmatter.trim()) {
    try {
      fm = (parseYaml(frontmatter) ?? {}) as Record<string, unknown>;
    } catch (err) {
      throw new Error(
        `SKILL.md frontmatter 解析失败: ${mdPath}\n${(err as Error).message}`,
      );
    }
  }

  const str = (v: unknown): string => (typeof v === "string" ? v : "");
  const map = (v: unknown): Record<string, string> => {
    if (!v || typeof v !== "object") return {};
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>).map(([k, val]) => [
        k,
        typeof val === "string" ? val : String(val ?? ""),
      ]),
    );
  };
  const arr = (v: unknown): string[] =>
    Array.isArray(v) ? v.map((x) => String(x)) : [];

  const id = str(fm.name) || fallbackId;

  // conventions: frontmatter key wins; otherwise body lines (strip "- ",
  // drop markdown headings).
  let conventions = arr(fm.conventions);
  if (!conventions.length) {
    conventions = body
      .split("\n")
      .map((l) => l.replace(/^\s*[-*]\s+/, "").trim())
      .filter((l) => l && !l.startsWith("#"));
  }

  return {
    id,
    name: str(fm.name) || id,
    description: str(fm.description) || id,
    structureRules: map(fm.structureRules),
    fileRolePrompts: map(fm.fileRolePrompts),
    conventions,
    ingestPriority: arr(fm.ingestPriority),
    excludePaths: arr(fm.excludePaths),
    sourcePath: mdPath,
  };
}

/** Minimal YAML emitter for frontmatter (flat maps / string arrays). */
function yamlStringify(obj: Record<string, unknown>): string {
  const lines: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    if (Array.isArray(v)) {
      lines.push(`${k}: [${v.map((x) => JSON.stringify(String(x))).join(", ")}]`);
    } else if (v && typeof v === "object") {
      lines.push(`${k}:`);
      for (const [sk, sv] of Object.entries(v as Record<string, unknown>)) {
        lines.push(`  ${sk}: ${String(sv)}`);
      }
    } else {
      lines.push(`${k}: ${String(v)}`);
    }
  }
  return lines.join("\n");
}
