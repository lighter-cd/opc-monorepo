/**
 * docblock-pipeline.ts — 注释自愈闭环编排（生成 → 静态矫正 → 自检 → LLM 修复 → 重生成）。
 *
 * 用法:
 *   npx tsx scripts/docblock-pipeline.ts <projectPath>
 *
 * 每轮循环:
 *   1. static-analysis.ts 生成（零 LLM，确定性）
 *   2. php-cs-fixer fix（零 LLM，格式合规：@tag 排序/对齐/@return void 禁令/缩进）
 *   3. static-analysis.ts 重跑（step2 可能改了源码）
 *   4. checkDocblocks 自检（零 LLM：覆盖率 + method/function 摘要必中文）
 *   5. 违规为 0 → 成功退出
 *   6. LLM 批量修复：按文件分组（[生成] 缺失 docblock / [翻译] 语种不符），
 *      每文件一次调用，只对 docblock 违规符号生成中文摘要
 *   7. docblock-writer 写回源码 → 回到 1
 *
 * 退出条件：违规 = 0（成功）或 MAX_ITER 轮后仍有违规（报错退出码 1）。
 * 静态步骤（1-4）零 token；LLM 只在修复轮介入，且只处理违规符号。
 */

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { InitializerAgent } from "../src/agents/initializer.agent.ts";
import { checkDocblocks, type DocblockViolation } from "../src/parsers/docblock-check.ts";
import { writePhpDocblock, writeShellComment } from "../src/parsers/docblock-writer.ts";
import type { ParseResult } from "../src/parsers/types.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const MAX_ITER = 5;
const projectPath = resolve(process.argv[2] ?? process.cwd());
const analysisPath = join(projectPath, ".ai/rag/static-analysis.json");

/** 1/3. 静态生成（零 LLM）。 */
function runStaticAnalysis(): boolean {
  const res = spawnSync("npx", ["tsx", "scripts/static-analysis.ts", projectPath], {
    cwd: ROOT,
    encoding: "utf-8",
  });
  if (res.status !== 0) {
    console.error(`static-analysis 失败: ${res.stderr?.slice(-500) ?? res.error}`);
    return false;
  }
  return true;
}

/** 2. php-cs-fixer 格式矫正（零 LLM，尽力而为：无配置/无 docker 则跳过）。 */
function runPhpCsFixer(): void {
  // 配置位置：项目根或一层子目录（src/）内。
  let configDir: string | null = null;
  for (const candidate of [projectPath, join(projectPath, "src")]) {
    if (existsSync(join(candidate, ".php-cs-fixer.dist.php"))) {
      configDir = candidate;
      break;
    }
  }
  if (!configDir) {
    console.log("  php-cs-fixer: 未找到 .php-cs-fixer.dist.php，跳过格式矫正");
    return;
  }
  const rel = configDir.slice(projectPath.length).replace(/^\/+/, "");
  const fixTarget = rel ? `/workspace/${rel}` : "/workspace";
  const res = spawnSync(
    "docker",
    [
      "run", "--rm", "-v", `${projectPath}:/workspace`, "--entrypoint", "php",
      "php-parser:latest",
      "/app/vendor/bin/php-cs-fixer", "fix",
      `--config=${fixTarget}/.php-cs-fixer.dist.php`, fixTarget,
    ],
    { encoding: "utf-8" },
  );
  if (res.error || res.status !== 0) {
    console.log("  php-cs-fixer: 跳过（docker/镜像不可用或执行失败）");
  }
}

/** 读 static-analysis.json 并执行自检。 */
function verify(): { violations: DocblockViolation[]; total: number } {
  const analysis = JSON.parse(readFileSync(analysisPath, "utf-8")) as Record<string, ParseResult>;
  return checkDocblocks(analysis);
}

/** 按文件分组违规，调 LLM 修复并写回源码。返回实际写回数。 */
async function fixViolations(violations: DocblockViolation[]): Promise<number> {
  const byFile = new Map<string, DocblockViolation[]>();
  for (const v of violations) {
    const list = byFile.get(v.file) ?? [];
    list.push(v);
    byFile.set(v.file, list);
  }

  const agent = new InitializerAgent();
  let written = 0;

  for (const [file, list] of byFile) {
    const tasks = list.map((v) => ({
      symbol: v.symbol,
      fix: v.type === "missing" ? ("generate" as const) : ("translate" as const),
    }));
    const results = await agent.fixDocblocks(projectPath, file, tasks, true);

    const absPath = join(projectPath, file);
    const lines = readFileSync(absPath, "utf-8").split("\n");
    let changed = false;

    // 降序处理（docblock 不重叠，降序避免行号偏移）。
    const ordered = [...tasks].sort((a, b) => b.symbol.startLine - a.symbol.startLine);
    for (const { symbol, fix } of ordered) {
      const name = symbol.function ?? symbol.class ?? "";
      const entry = results.get(name);
      if (!entry?.summary) continue;
      const outcome =
        file.endsWith(".sh")
          ? writeShellComment(lines, symbol.startLine, entry.summary, symbol.kind === "script" ? "script" : "function")
          : writePhpDocblock(lines, symbol.startLine, entry.summary);
      if (outcome !== "skipped") {
        changed = true;
        written++;
      } else {
        console.log(`    跳过 ${file}::${name}（写回防御: 上方已有注释或摘要为空）`);
      }
    }
    if (changed) writeFileSync(absPath, lines.join("\n"), "utf-8");
  }
  return written;
}

async function main(): Promise<void> {
  console.log(`docblock-pipeline: ${projectPath}（最多 ${MAX_ITER} 轮）`);
  for (let iter = 1; iter <= MAX_ITER; iter++) {
    console.log(`\n— 第 ${iter} 轮 —`);
    if (!runStaticAnalysis()) process.exit(1);
    runPhpCsFixer();
    runStaticAnalysis(); // fixer 可能改了源码，重跑一次
    const { violations, total } = verify();
    if (violations.length === 0) {
      console.log(`\ndocblock-pipeline: 通过 — ${total} 个符号，覆盖率 100%，摘要均为中文（${iter} 轮收敛）。`);
      return;
    }
    const missing = violations.filter((v) => v.type === "missing").length;
    const language = violations.length - missing;
    console.log(`  自检: ${violations.length} 处违规（缺失 ${missing} / 语种 ${language}），LLM 修复中…`);
    for (const v of violations.slice(0, 10)) {
      console.log(`    ${v.file}::${v.symbol.function ?? v.symbol.class ?? "(script)"} (行 ${v.symbol.startLine}) — ${v.issue}`);
    }
    if (violations.length > 10) console.log(`    … 其余 ${violations.length - 10} 处`);
    const written = await fixViolations(violations);
    console.log(`  写回源码: ${written} 处`);
  }
  console.error(`\ndocblock-pipeline: 失败 — ${MAX_ITER} 轮后仍有违规（检查 LLM 输出或手工处理）`);
  process.exit(1);
}

await main();
