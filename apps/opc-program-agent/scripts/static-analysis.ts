/**
 * static-analysis.ts — CODE 层符号分析 runner（PHP 容器 + shell 正则）。
 *
 * 用法:
 *   npx tsx scripts/static-analysis.ts <projectPath>
 *
 * 输出:
 *   <projectPath>/.ai/rag/static-analysis.json（与 ops-analysis.json 并列）
 *
 * 收录范围（分层互斥，docs/04-RAG.md §8.7）：
 *   - *.php           → php-parser 容器（language: "php"）
 *   - opsRole() 为 null 的 *.sh（测试/工具脚本：API_tests/、tests/ 等测试目录内，
 *     以及 scripts/、docker/ 之外的散落脚本如 run_tests.sh）→ shell 正则
 *     （language: "shell"）
 *   - scripts/、docker/ 内的 *.sh 属于 OPS 层 → 不在此收录（由 ops-analysis.ts 负责）
 *   - 其余文件 → 不收录
 */

import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { scanProjectTree } from "../src/tools/file-scanner.tool.ts";
import { parsePhpFiles } from "../src/parsers/php-parser.ts";
import { parseShell } from "../src/parsers/shell-parser.ts";
import { opsRole } from "../src/parsers/ops-parser.ts";
import type { ParseResult } from "../src/parsers/types.ts";

const projectPath = resolve(process.argv[2] ?? process.cwd());

const nodes = scanProjectTree(projectPath);
const phpFiles = nodes.filter((n) => n.ext === ".php").map((n) => n.path);
const shellFiles = nodes
  .filter((n) => n.ext === ".sh" && opsRole(n.path) === null)
  .map((n) => n.path);

const results: Record<string, ParseResult> = {};

if (phpFiles.length > 0) {
  const php = await parsePhpFiles(projectPath, phpFiles);
  for (const [p, r] of php) results[p] = r;
}

for (const p of shellFiles) {
  try {
    results[p] = parseShell(p, readFileSync(join(projectPath, p), "utf-8"));
  } catch (err) {
    console.error(`skip ${p}: ${(err as Error).message}`);
  }
}

// docblock 为唯一权威（docs/04-RAG.md §7.3）：每次全量重写，不做旧结果合并——
// 迁移期字段 summary（backfill 产物）与其备份/合并逻辑已随注释 100% 覆盖移除。
const OUT = join(projectPath, ".ai/rag/static-analysis.json");
const outAbs = OUT;
mkdirSync(join(outAbs, ".."), { recursive: true });
writeFileSync(outAbs, JSON.stringify(results, null, 2) + "\n", "utf-8");

console.log(
  `static-analysis: ${Object.keys(results).length} 个文件 → ${outAbs}\n` +
    `  php=${Object.keys(results).filter((p) => p.endsWith(".php")).length} ` +
    `shell=${Object.keys(results).filter((p) => p.endsWith(".sh")).length}`,
);
