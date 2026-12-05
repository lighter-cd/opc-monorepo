/**
 * docblock-check.ts — docblock 合规检查（零 LLM，纯静态）。
 *
 * verify-docblocks.ts（CLI）与 docblock-pipeline.ts（自愈闭环）共用的
 * 检查逻辑。检查项:
 *   1. 覆盖率：所有符号 docblock 非空（docblock 为唯一权威，空串 = 规范违规）
 *   2. 语言：method/function 的 docblock 首句必须中文（CJK 命中且无假名）；
 *      class/interface/trait/script 豁免——类级可英文（架构文档）、
 *      脚本头部 banner 可英文（语言策略，见 docs/agent_struct.md §6.6/§6.7）
 *
 * 语种歧义说明（docs/agent_struct.md §6.7）:
 *   CJK 统一表意文字区（U+4E00–U+9FFF）中日韩共享码位——日文注释必命中
 *   CJK 判据。用假名排除拦截（现代日语必含假名）；纯汉字日文为已知局限。
 *   TODO(语种全局设置)：project-config 增加全局语种配置后，语言判定按
 *   项目语种切换，中文为默认值。
 */

import type { ParsedSymbol, ParseResult } from "./types.ts";

/** CJK 统一表意文字（中日韩共享码位）。 */
const CJK_RE = /[一-鿿]/;
/** 平假名 + 片假名（含假名 → 判日文而非中文）。 */
const KANA_RE = /[぀-ヿ]/;

/** 中文判定：CJK 命中且无假名（默认语种中文，待全局语种设置接入后参数化）。 */
export function isChinese(doc: string): boolean {
  return CJK_RE.test(doc) && !KANA_RE.test(doc);
}

/** 语言豁免的 kind：类级（架构文档）与脚本级（头部 banner）可保留英文。 */
export const LANGUAGE_EXEMPT = new Set(["class", "interface", "trait", "script"]);

export interface DocblockViolation {
  file: string;
  symbol: ParsedSymbol;
  /** "missing" = docblock 为空（需生成）；"language" = 摘要非中文（需翻译）。 */
  type: "missing" | "language";
  issue: string;
}

export interface CheckResult {
  violations: DocblockViolation[];
  total: number;
}

/** 对 static-analysis.json 产物执行检查。 */
export function checkDocblocks(analysis: Record<string, ParseResult>): CheckResult {
  const violations: DocblockViolation[] = [];
  let total = 0;
  for (const [file, info] of Object.entries(analysis)) {
    if (!info?.symbols) continue;
    for (const s of info.symbols) {
      total++;
      if (!s.docblock) {
        violations.push({ file, symbol: s, type: "missing", issue: "docblock 为空（覆盖率缺失）" });
        continue;
      }
      if (LANGUAGE_EXEMPT.has(s.kind)) continue;
      if (!isChinese(s.docblock)) {
        violations.push({
          file,
          symbol: s,
          type: "language",
          issue: `摘要非中文: ${s.docblock.slice(0, 60)}`,
        });
      }
    }
  }
  return { violations, total };
}
