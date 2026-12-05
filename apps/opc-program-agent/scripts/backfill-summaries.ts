/**
 * backfill-summaries.ts — static-analysis.json 缺失摘要补齐（LLM 补充步骤）。
 *
 * 用法:
 *   npx tsx scripts/backfill-summaries.ts <projectPath> [--dry-run]
 *
 * 背景:
 *   static-analysis.json 的 docblock 是**确定性**源码注释提取（零 LLM），
 *   源码注释不全时为空串。即使未来规范强制注释，legacy 代码仍会缺失——
 *   本脚本是常态化的补充步骤：对 docblock 为空的符号，按文件批量调 LLM
 *   生成推断摘要，写入新增的 `summary` 字段。
 *
 * 语义（docs/04-RAG.md §7.3）:
 *   - docblock  = 源码注释（确定性，重跑 static-analysis.ts 时由源码决定）
 *   - summary   = LLM 推断摘要（本脚本产物）
 *
 * 已废弃（2026-08-11）: 注释规范强制 + PR 审核下缺口由源码注释补齐。
 *   static-analysis.ts 的 summary 合并/备份逻辑已删除——本脚本产物不会跨重跑
 *   保留（重跑即丢）。保留仅为 legacy 存量兼容，新项目勿用。
 *
 * 增量性:
 *   - 只补 docblock === "" 且尚无 summary 的符号（已有 summary 跳过）
 *   - 每文件一次 LLM 调用（一次覆盖该文件全部缺失符号），控制 token 成本
 *   - --dry-run 只统计待补数量，不调 LLM
 */

import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { getConfig } from "../src/config.ts";
import type { ParsedSymbol, ParseResult } from "../src/parsers/types.ts";

const [, , projectPathArg, dryRunFlag] = process.argv;
const projectPath = resolve(projectPathArg ?? process.cwd());
const dryRun = dryRunFlag === "--dry-run";
const OUT = join(projectPath, ".ai/rag/static-analysis.json");

const analysis = JSON.parse(readFileSync(OUT, "utf-8")) as Record<string, ParseResult>;

/** 缺摘要符号：docblock 为空且尚无 summary。 */
const missing = new Map<string, Array<{ symbol: ParsedSymbol; index: number }>>();
for (const [filePath, info] of Object.entries(analysis)) {
  info.symbols.forEach((symbol, index) => {
    if (symbol.docblock === "" && !symbol.summary) {
      if (!missing.has(filePath)) missing.set(filePath, []);
      missing.get(filePath)!.push({ symbol, index });
    }
  });
}

const total = [...missing.values()].reduce((n, l) => n + l.length, 0);
console.log(
  `待补符号: ${total} 个（${missing.size} 个文件, ${dryRun ? "dry-run 不调用 LLM" : "每文件一次 LLM 调用"}）`,
);
if (dryRun) {
  for (const [f, list] of missing) {
    console.log(`  ${f}: ${list.length} 个 ${list.map((x) => x.symbol.function ?? x.symbol.class ?? "(script)").slice(0, 6).join(", ")}${list.length > 6 ? "…" : ""}`);
  }
  process.exit(0);
}

const config = getConfig();
let okCount = 0;
let failedFiles = 0;

for (const [filePath, list] of missing) {
  const content = readFileSync(join(projectPath, filePath), "utf-8");
  const lines = content.split("\n");
  const snippets: string[] = [];
  for (const { symbol } of list) {
    const slice = lines.slice(symbol.startLine - 1, Math.min(symbol.endLine, symbol.startLine + 39));
    snippets.push(
      `// ${symbol.kind} ${symbol.function ?? symbol.class ?? "?"} (行 ${symbol.startLine}-${symbol.endLine})\n${slice.join("\n")}`,
    );
  }
  const symbolText = list
    .map(({ symbol }) => {
      const name = symbol.function ?? symbol.class ?? "?";
      return `- ${symbol.kind} ${name} (行 ${symbol.startLine}-${symbol.endLine})`;
    })
    .join("\n");
  const prompt = [
    `为文件中无注释的符号生成中文摘要。`,
    "",
    `文件: ${filePath}`,
    "",
    "需要摘要的符号：",
    symbolText,
    "",
    "相关源码片段：",
    snippets.join("\n\n"),
    "",
    "规则：",
    "1. 每个摘要 1 句，概括该符号做什么（行为+目的），不超过 40 字。",
    "2. 只输出 JSON，不要解释。",
    '输出 JSON: {"summaries": [{"name": "<符号名>", "summary": "<摘要>"}]}',
  ].join("\n");

  const stream = query({
    prompt,
    options: {
      env: { ...process.env },
      model: config.model,
      systemPrompt: "你是代码摘要专家。",
      allowedTools: [],
      maxTurns: 5,
      cwd: projectPath,
    },
  });

  let text = "";
  let isError = false;
  try {
    for await (const message of stream) {
      if (message.type === "result") {
        isError = !!message.is_error;
        text = "result" in message ? message.result : "";
      }
    }
  } catch (err) {
    console.error(`[${filePath}] LLM 调用失败: ${(err as Error).message}`);
    failedFiles++;
    continue;
  }
  if (isError) {
    console.error(`[${filePath}] LLM 返回错误，跳过`);
    failedFiles++;
    continue;
  }

  const cleaned = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  let parsed: { summaries?: Array<{ name: string; summary?: string }> } | null = null;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    /* 解析失败按空处理 */
  }
  const byName = new Map((parsed?.summaries ?? []).map((s) => [s.name, s.summary ?? ""]));

  // 按 name 匹配写回；同名符号取先出现的未赋值者
  const taken = new Set<number>();
  let fileOk = 0;
  for (const { symbol, index } of list) {
    const name = symbol.function ?? symbol.class ?? "?";
    const candidates = byName.get(name);
    if (candidates && !taken.has(index)) {
      analysis[filePath].symbols[index].summary = candidates;
      taken.add(index);
      fileOk++;
    }
  }
  okCount += fileOk;
  if (fileOk < list.length) failedFiles++;
  console.log(
    `  ${filePath}: ${fileOk}/${list.length} 补成功${fileOk < list.length ? `（${list.length - fileOk} 个未匹配）` : ""}`,
  );
}

writeFileSync(OUT, JSON.stringify(analysis, null, 2) + "\n", "utf-8");
const remaining = [...Object.values(analysis)].reduce(
  (n, info) => n + info.symbols.filter((s) => s.docblock === "" && !s.summary).length,
  0,
);
console.log(
  `完成: 补 ${okCount}/${total} 个, 剩缺 ${remaining} 个, 失败文件 ${failedFiles} 个 → ${OUT}`,
);
