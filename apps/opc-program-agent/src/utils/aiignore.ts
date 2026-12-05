/**
 * .aiignore — 项目级忽略清单（.gitignore 风格的简化版）。
 *
 * 允许用户把不在任何技能 excludePaths 规范中的路径指定为忽略：
 * 这些路径不出现在结构校准的 role 匹配与 others 桶中、不进入 RAG、
 * 不消耗 LLM 摘要 token（探索只承认其文件名存在性）。
 *
 * 位置：init 目标目录根（与 .ai/ 同级），文件名 `.aiignore`。
 * 语法：每行一个条目；`#` 开头为注释；空行忽略。
 *   - 不含 "/" 的条目：匹配任意层级的同名目录/文件（与 skill
 *     excludePaths 单段模式一致），如 `jingxue`
 *   - 含 "/" 的条目：相对项目根，匹配该路径本身及其下所有内容（目录前缀），
 *     如 `vendor/cache`、`tests/fixtures/data`
 *
 * 与 skill excludePaths 的区别：excludePaths 由技能声明、随技能复用；
 * .aiignore 由项目所有者声明、随项目走（可提交进版本库）。
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export interface Aiignore {
  /** 单段模式：任意层级同名即忽略。 */
  segments: Set<string>;
  /** 路径模式：相对项目根，exact 或目录前缀匹配。 */
  paths: string[];
}

export function loadAiignore(projectRoot: string): Aiignore {
  const file = join(projectRoot, ".aiignore");
  if (!existsSync(file)) return { segments: new Set(), paths: [] };
  const segments = new Set<string>();
  const paths: string[] = [];
  for (const raw of readFileSync(file, "utf-8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    if (line.includes("/")) {
      // 规范化：去掉前导 ./ 与尾部 /（含 "/" 即视为目录前缀模式）。
      const norm = line.replace(/^\.\//, "").replace(/\/+$/, "");
      if (norm) paths.push(norm);
    } else {
      segments.add(line);
    }
  }
  return { segments, paths };
}

/** 相对路径是否命中 .aiignore。空 Aiignore 恒为 false。 */
export function isAiignoreExcluded(relPath: string, ai: Aiignore): boolean {
  if (ai.segments.size === 0 && ai.paths.length === 0) return false;
  const norm = relPath.replace(/^\.\//, "").replace(/\/+$/, "");
  for (const seg of ai.segments) {
    if (norm.split("/").includes(seg)) return true;
  }
  for (const p of ai.paths) {
    if (norm === p || norm.startsWith(`${p}/`)) return true;
  }
  return false;
}
