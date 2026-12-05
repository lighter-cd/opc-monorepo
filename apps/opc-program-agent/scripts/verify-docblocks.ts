/**
 * verify-docblocks.ts — static-analysis.json 产物自检 CLI（零 LLM，纯静态）。
 *
 * 用法:
 *   npx tsx scripts/verify-docblocks.ts <projectPath> [--json]
 *
 * 检查逻辑在 src/parsers/docblock-check.ts（与 docblock-pipeline 共用）:
 *   1. 覆盖率：所有符号 docblock 非空（docblock 为唯一权威，空串 = 规范违规）
 *   2. 语言：method/function 的 docblock 首句必须中文（CJK 命中且无假名）；
 *      class/interface/trait/script 豁免（语言策略，见 docs/agent_struct.md §6.6/§6.7）
 *
 * 输出:
 *   - 默认：人类可读违规清单（stderr），违规即退出码 1
 *   - --json：{"violations":[{file,symbol,type,issue}...],"total":N}（stdout，
 *     供 docblock-pipeline 程序化消费；违规时同样退出码 1）
 */

import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { ParseResult } from "../src/parsers/types.ts";
import { checkDocblocks } from "../src/parsers/docblock-check.ts";

const args = process.argv.slice(2);
const projectPath = resolve(args[0] ?? process.cwd());
const jsonMode = args.includes("--json");

const analysis = JSON.parse(
  readFileSync(join(projectPath, ".ai/rag/static-analysis.json"), "utf-8"),
) as Record<string, ParseResult>;

const { violations, total } = checkDocblocks(analysis);

if (jsonMode) {
  console.log(
    JSON.stringify({
      violations: violations.map((v) => ({
        file: v.file,
        symbol: v.symbol,
        type: v.type,
        issue: v.issue,
      })),
      total,
    }),
  );
} else if (violations.length > 0) {
  console.error(`verify-docblocks: ${violations.length} 处违规（符号总数 ${total}）`);
  for (const v of violations) {
    const name = v.symbol.function ?? v.symbol.class ?? "(script)";
    console.error(`  ${v.file}::${name} (行 ${v.symbol.startLine}) — ${v.issue}`);
  }
} else {
  console.log(`verify-docblocks: 通过 — ${total} 个符号，覆盖率 100%，method/function 摘要均为中文。`);
}

process.exit(violations.length > 0 ? 1 : 0);
