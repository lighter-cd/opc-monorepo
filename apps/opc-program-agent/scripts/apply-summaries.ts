/**
 * apply-summaries.ts — 把 LLM 补齐的摘要写回源码注释（PHPDoc / shell 注释）。
 *
 * 用法:
 *   npx tsx scripts/apply-summaries.ts <projectPath> [--dry-run]
 *
 * 流程定位:
 *   backfill-summaries.ts 把推断摘要写入 static-analysis.json 的 summary 字段
 *   （知识产物侧），本脚本把同一份摘要**写回源码注释**——注释成为源码一部分，
 *   重跑 static-analysis.ts 后这些符号的 docblock 由源码注释决定。
 *
 * 已废弃（2026-08-11）: 注释规范强制 + PR 审核下注释直接在源码补齐。
 *   static-analysis.ts 的 summary 合并逻辑已删除，产物不跨重跑保留。
 *   保留仅为 legacy 存量兼容，新项目勿用。
 *
 * 规则:
 *   - 只处理 docblock === "" 且有 summary 的符号（源码已有注释的不动）
 *   - PHP（language: php）：class/interface/trait/method/function 定义行的
 *     前一行插入单行 PHPDoc（前后各一个星号对包住摘要文本）
 *   - shell 函数：`name() {` 前一行插入 `# summary`；
 *     script 级符号（无头部注释）：shebang 行后插入 `# summary`
 *   - 防御重复插入：插入点上方最近非空行已是注释（PHPDoc 星号开头 / `#`）则跳过
 *     （正常流程下重跑分析后 docblock 非空，自然幂等）
 *   - 按 startLine 降序插入，避免行号偏移
 */

import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { ParsedSymbol, ParseResult } from "../src/parsers/types.ts";

const [, , projectPathArg, dryRunFlag] = process.argv;
const projectPath = resolve(projectPathArg ?? process.cwd());
const dryRun = dryRunFlag === "--dry-run";
const ANALYSIS = join(projectPath, ".ai/rag/static-analysis.json");

const analysis = JSON.parse(readFileSync(ANALYSIS, "utf-8")) as Record<string, ParseResult>;

/** 待写回：docblock 为空且有 LLM summary。 */
const pending = new Map<string, ParsedSymbol[]>();
for (const [filePath, info] of Object.entries(analysis)) {
  const list = info.symbols.filter((s) => s.docblock === "" && !!s.summary);
  if (list.length > 0) pending.set(filePath, list);
}

const total = [...pending.values()].reduce((n, l) => n + l.length, 0);
console.log(`待写回: ${total} 个符号 / ${pending.size} 个文件${dryRun ? "（dry-run）" : ""}`);

/**
 * 生成注释行；summary 清洗为单行，并转义可能终止注释的星号-斜杠序列。
 * 注释风格**按文件类型**决定（.sh 用井号注释，其他用 PHPDoc）——曾按符号
 * kind 区分，导致 shell 函数被写成 PHPDoc 形态，运行时被 bash 当命令执行！
 */
function commentFor(filePath: string, symbol: ParsedSymbol, summary: string): string {
  const text = summary.replace(/\s+/g, " ").replace(/\*\//g, "*\\/").trim();
  return filePath.endsWith(".sh") ? `# ${text}` : `/** ${text} */`;
}

/** 插入点上方最近非空行是否已是注释（防御重复插入）。 */
function hasCommentAbove(lines: string[], insertIdx: number): boolean {
  for (let i = insertIdx - 1; i >= 0; i--) {
    const t = lines[i].trim();
    if (t === "") continue;
    if (t.startsWith("/**") || t.startsWith("/*") || t.startsWith("*")) return true;
    if (t.startsWith("#") && !t.startsWith("#!")) return true;
    return false;
  }
  return false;
}

let changedFiles = 0;
let written = 0;
const skipped: string[] = [];

for (const [filePath, symbols] of pending) {
  const abs = join(projectPath, filePath);
  let content: string;
  try {
    content = readFileSync(abs, "utf-8");
  } catch (err) {
    console.error(`[${filePath}] 读取失败，跳过: ${(err as Error).message}`);
    continue;
  }
  const lines = content.split("\n");
  // (插入 0-based 行号, 注释文本)，降序处理避免行号偏移
  const ops: Array<{ idx: number; text: string }> = [];
  let fileOk = 0;

  for (const symbol of symbols) {
    const summary = symbol.summary ?? "";
    if (!summary) continue;
    let idx: number;
    if (symbol.kind === "script") {
      idx = lines[0]?.startsWith("#!") ? 1 : 0; // shebang 后
    } else {
      idx = symbol.startLine - 1; // 定义行前一行
    }
    if (hasCommentAbove(lines, idx)) {
      skipped.push(`${filePath}::${symbol.function ?? symbol.class ?? "(script)"}`);
      continue;
    }
    ops.push({ idx, text: commentFor(filePath, symbol, summary) });
    fileOk++;
  }

  if (ops.length === 0) continue;
  ops.sort((a, b) => b.idx - a.idx);
  for (const { idx, text } of ops) lines.splice(idx, 0, text);
  if (!dryRun) {
    writeFileSync(abs, lines.join("\n"), "utf-8");
  }
  changedFiles++;
  written += fileOk;
  console.log(`  ${filePath}: ${fileOk} 处注释${dryRun ? "（未写入）" : ""}`);
}

console.log(
  dryRun
    ? `dry-run: 将写 ${written}/${total} 处注释到 ${changedFiles} 个文件`
    : `完成: ${written}/${total} 处注释写入 ${changedFiles} 个文件${skipped.length ? `, 跳过 ${skipped.length} 处（上方已有注释）` : ""}`,
);
