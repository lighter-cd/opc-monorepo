/**
 * ops-analysis.ts — OPS 层（运维/部署）确定性分析 runner。
 *
 * 用法:
 *   npx tsx scripts/ops-analysis.ts <projectPath> [--out <相对输出路径>]
 *
 * 输出:
 *   <projectPath>/.ai/rag/ops-analysis.json  （独立文档，与 static-analysis.json 并列，
 *                                             不合并进符号分析——符号层管代码，本文件管运维）
 *
 * 约定:
 *   目录/文件名 → 解析方式 见 docs/04-RAG.md §8。分析全部确定性（零 LLM），
 *   按文件路径模式分派：docker-compose* / Dockerfile* / .env*|env.* / *.sh / docker/<svc>/。
 */

import { readdirSync, statSync, mkdirSync, writeFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { analyzeOpsFile, type OpsFileAnalysis } from "../src/parsers/ops-parser.ts";
import { DEFAULT_EXCLUDES } from "../src/tools/file-scanner.tool.ts";

/** 深度优先收集项目内全部文件（跳过 DEFAULT_EXCLUDES）。 */
function collectFiles(root: string, dir: string, relDir: string, out: string[]): void {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (DEFAULT_EXCLUDES.includes(e.name)) continue;
    const rel = relDir ? `${relDir}/${e.name}` : e.name;
    const abs = join(dir, e.name);
    if (e.isDirectory()) {
      collectFiles(root, abs, rel, out);
    } else if (e.isFile()) {
      out.push(rel);
    }
  }
}

const [, , projectPathArg, outFlag, outValue] = process.argv;
const projectPath = resolve(projectPathArg ?? process.cwd());
const outRel = outFlag === "--out" && outValue ? outValue : ".ai/rag/ops-analysis.json";

const files: string[] = [];
collectFiles(projectPath, projectPath, "", files);

const results: Record<string, OpsFileAnalysis> = {};
const counts: Record<string, number> = { compose: 0, dockerfile: 0, env: 0, "shell-script": 0, config: 0 };

for (const rel of files.sort()) {
  const analysis = analyzeOpsFile(rel, join(projectPath, rel));
  if (analysis === null) continue;
  results[rel] = analysis;
  counts[analysis.kind]++;
}

const outAbs = join(projectPath, outRel);
mkdirSync(join(outAbs, ".."), { recursive: true });
writeFileSync(outAbs, JSON.stringify(results, null, 2) + "\n", "utf-8");

console.log(
  `ops-analysis: ${Object.keys(results).length} 个文件 → ${outAbs}\n` +
    `  compose=${counts.compose} dockerfile=${counts.dockerfile} env=${counts.env} shell=${counts["shell-script"]} config=${counts.config}`,
);
