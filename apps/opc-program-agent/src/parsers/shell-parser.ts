/**
 * ShellParser — shell 脚本符号提取（Node 侧正则，零容器、零 LLM）。
 *
 * 服务对象：CODE 层的测试/工具脚本——即 opsRole() === null 的 *.sh
 * （API_tests/、tests/ 等测试目录内，以及 scripts/、docker/ 之外的散落脚本）。
 * 运维脚本（scripts/、docker/ 内）由 ops-parser 承担，两处互斥（docs/04-RAG.md §8.7）。
 *
 * shell 没有 AST 级解析器，且测试脚本多是**顺序脚本**（无函数定义，如
 * API_tests/*.sh：section 步骤 + do_curl 断言封装），函数级符号抓不住价值，
 * 因此输出两类符号：
 *   - 脚本级（kind: "script"）：头部注释首句 docblock、source 依赖 imports、
 *     端点调用 endpoints（do_curl/curl 的 METHOD /path）、行号覆盖全文件。
 *   - 函数级（kind: "function"）：name() { 定义 + 上方注释块 docblock + 行号。
 */

import type { ParsedSymbol, ParseResult } from "./types.ts";

/** 本解析器输出的 language 取值。 */
export const SHELL_LANGUAGE = "shell";

/** 顺序脚本的断言式请求封装：do_curl POST /api/pay/create → "POST /api/pay/create"。 */
const DO_CURL_RE = /^\s*do_curl\s+([A-Z]+)\s+(\S+)/gm;
/** 函数定义（bash 风格 name() {）。 */
const FUNCTION_RE = /^\s*([A-Za-z_][A-Za-z0-9_-]*)\s*\(\s*\)\s*\{/gm;
/** source 依赖：source ./helpers.sh / . ./helpers.sh。 */
const SOURCE_RE = /^\s*(?:source|\.)\s+(\S+)/gm;
/** 装饰线：# ============ / # ---- ----（注释块中的纯分隔行）。 */
const DECOR_RE = /^#?[\s=*#\-]{6,}$/;

/**
 * 解析单个 shell 脚本。
 * @param _filePath 相对路径（当前仅用于语义一致，未参与提取）
 * @param content 脚本全文
 */
export function parseShell(_filePath: string, content: string): ParseResult {
  const lines = content.split(/\r?\n/);
  const symbols: ParsedSymbol[] = [];

  // 文件级 source 依赖（挂到所有符号，与 php 的 use 同语义）
  const imports = dedupe(
    [...content.matchAll(SOURCE_RE)].map((m) => m[1]),
  );

  // 脚本级符号
  symbols.push({
    kind: "script",
    static: false,
    imports,
    endpoints: extractEndpoints(content),
    startLine: 1,
    endLine: lines.length,
    docblock: headerDocblock(lines),
  });

  // 函数级符号
  const fnMatches = [...content.matchAll(FUNCTION_RE)];
  for (let i = 0; i < fnMatches.length; i++) {
    const m = fnMatches[i];
    const start = m.index !== undefined ? m.index : 0;
    const nextStart = fnMatches[i + 1]?.index ?? content.length;
    const lineOf = (pos: number): number => content.slice(0, pos).split("\n").length;
    symbols.push({
      kind: "function",
      function: m[1],
      static: false,
      imports,
      startLine: lineOf(start),
      endLine: lineOf(nextStart) - 1,
      docblock: functionDocblock(lines, lineOf(start) - 2), // 定义行的上一行往前找
    });
  }

  return { language: SHELL_LANGUAGE, symbols };
}

/** 头部注释块首句：跳过 shebang 与装饰线，取第一段注释内容的首行。 */
function headerDocblock(lines: string[]): string {
  const parts: string[] = [];
  for (const line of lines) {
    const l = line.trim();
    if (l.startsWith("#!")) continue;
    if (!l.startsWith("#")) break;
    const text = stripComment(l);
    if (!text) continue; // 装饰线/空注释行
    parts.push(text);
  }
  return parts[0] ?? "";
}

/** 函数上方的注释块首句：从函数定义行向上收集连续注释行，去装饰线。 */
function functionDocblock(lines: string[], aboveLine: number): string {
  const parts: string[] = [];
  for (let i = aboveLine; i >= 0 && parts.length < 3; i--) {
    const l = lines[i]?.trim();
    if (l === undefined || (!l.startsWith("#") && l !== "")) break;
    if (!l.startsWith("#")) continue;
    const text = stripComment(l);
    if (!text) continue;
    parts.unshift(text);
  }
  return parts[0] ?? "";
}

/** 去注释符号与装饰线，返回注释内容；装饰线/空返回 ""。 */
function stripComment(line: string): string {
  const t = line.replace(/^#+\s*/, "").trim();
  if (!t || DECOR_RE.test(t) || t.startsWith("shellcheck")) return "";
  return t.slice(0, 120);
}

/** do_curl / curl 端点提取：METHOD /path 形式，去重保序。 */
function extractEndpoints(content: string): string[] {
  const out: string[] = [];
  for (const m of content.matchAll(DO_CURL_RE)) out.push(`${m[1]} ${m[2]}`);
  for (const line of content.split(/\r?\n/)) {
    if (!/\bcurl\b/.test(line) || /do_curl/.test(line)) continue;
    const method = /-X\s+([A-Z]+)/.exec(line)?.[1] ?? "GET";
    const path = /\$?\{?BASE_URL\}?\s*\/?([^\s"'`]+)/.exec(line)?.[1];
    if (path) out.push(`${method} ${path}`);
  }
  return dedupe(out).sort();
}

function dedupe(arr: string[]): string[] {
  return [...new Set(arr)];
}
