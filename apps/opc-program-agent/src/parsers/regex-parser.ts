/**
 * RegexParser — 多语言正则符号提取（默认实现，零依赖）。
 *
 * 覆盖：PHP（无 php 环境时的降级）、TypeScript/JavaScript、Dockerfile、
 * Shell、环境变量、YAML。专有解析器（如 nikic/php-parser）到位后
 * 对应语言的精确解析优先，本实现仍作为兜底。
 *
 * 定位策略：
 *   - PHP/TS：`/**` docblock 与其后最近的声明关联（首句提取）
 *   - 其他语言：无可提取声明则返回空 symbols（摄取层回退文件级 LLM 摘要）
 */

import type { ParseResult, Parser, ParsedSymbol } from "./types.ts";

/** 提取 docblock/JSDoc 首句（去掉外壳与 @tag 行，取第一段自然语言）。 */
function docblockFirstSentence(raw: string): string {
  const lines = raw.split("\n");
  const text: string[] = [];
  for (const line of lines) {
    let l = line.trim();
    l = l.replace(/^\/\*\*?/, "").replace(/\*\/$/, "");
    l = l.replace(/^\*/, "").trim();
    if (!l || l.startsWith("@")) continue;
    text.push(l);
  }
  const joined = text.join(" ");
  const m = /^(.+?[。！？.!?])(\s|$)/u.exec(joined);
  if (m) return m[1];
  return [...joined].slice(0, 120).join("");
}

/**
 * 正则关联 docblock 与声明：docblock 的位置必须在声明之前，
 * 且中间只能隔空白/注释。返回 docblock 首句。
 */
function docblockBefore(content: string, declStart: number): string {
  const before = content.slice(0, declStart);
  const m = /\/\*\*([\s\S]*?)\*\/\s*$/.exec(before);
  if (!m) return "";
  // 若 docblock 与声明之间隔着其他代码（如 `}`），不算关联
  const gap = before.slice(m.index + m[0].length);
  if (/\S/.test(gap.replace(/\/\/[^\n]*\n/g, ""))) return "";
  return docblockFirstSentence(m[1]);
}

export class RegexParser implements Parser {
  readonly name = "regex";

  parse(filePath: string, content: string): ParseResult | null {
    const lang = detectLanguage(filePath);
    if (!lang) return null;
    const symbols = extractByLanguage(lang, filePath, content);
    return { language: lang, symbols };
  }
}

function detectLanguage(filePath: string): string | null {
  const base = filePath.split("/").pop() ?? "";
  if (/\.php$/i.test(base)) return "php";
  if (/\.(ts|tsx)$/i.test(base)) return "typescript";
  if (/\.(js|jsx|mjs|cjs)$/i.test(base)) return "javascript";
  if (/\.(sh|bash|zsh)$/i.test(base) || (!base.includes(".") && /^[\w-]+$/.test(base) && base !== "Dockerfile")) return "shell";
  if (/\.(env)(\.\w+)?$/i.test(base) || base === ".env") return "env";
  if (/\.(yml|yaml)$/i.test(base)) return "yaml";
  if (base === "Dockerfile" || /\.dockerfile$/i.test(base)) return "dockerfile";
  return null;
}

function extractByLanguage(lang: string, filePath: string, content: string): ParsedSymbol[] {
  switch (lang) {
    case "php": return extractPhp(content);
    case "typescript":
    case "javascript": return extractJs(content);
    case "dockerfile": return extractDockerfile(content);
    case "shell": return extractShell(content);
    case "env": return extractEnv(content);
    case "yaml": return extractYaml(content);
    default: return [];
  }
}

// ── PHP（正则降级版：无 php 环境时使用） ───────────────────────────────

function extractPhp(content: string): ParsedSymbol[] {
  const symbols: ParsedSymbol[] = [];
  const nsMatch = /namespace\s+([^;{]+)/.exec(content);
  const namespace = nsMatch ? nsMatch[1].trim() : "";

  const imports: string[] = [];
  for (const m of content.matchAll(/^\s*use\s+([^;]+?)\s*;/gm)) {
    const name = m[1].trim();
    if (!name.startsWith("function ") && !name.startsWith("const ")) imports.push(name);
  }

  const classRe = /\b(?:abstract\s+|final\s+)?(?:class|interface|trait)\s+(\w+)/g;
  for (const m of content.matchAll(classRe)) {
    const doc = docblockBefore(content, m.index);
    const start = lineNumber(content, m.index);
    symbols.push({
      namespace,
      class: m[1],
      kind: m[0].includes("interface") ? "interface" : m[0].includes("trait") ? "trait" : "class",
      visibility: "public",
      static: false,
      imports: [...imports],
      startLine: start,
      // 正则能力极限：粗估类体长度（后续方法行号会更精确）
      endLine: start + 60,
      docblock: doc,
    });
  }

  const fnRe = /\b(?:public|protected|private)\s+(?:static\s+)?function\s+(\w+)\s*\(/g;
  for (const m of content.matchAll(fnRe)) {
    const start = lineNumber(content, m.index);
    symbols.push({
      namespace,
      class: findEnclosingClass(content, m.index),
      function: m[1],
      kind: "method",
      visibility: m[0].includes("protected") ? "protected" : m[0].includes("private") ? "private" : "public",
      static: /static\s+function/.test(m[0]),
      imports: [...imports],
      startLine: start,
      endLine: start + 30,
      docblock: docblockBefore(content, m.index),
    });
  }
  return symbols;
}

// ── TypeScript / JavaScript ────────────────────────────────────────────

function extractJs(content: string): ParsedSymbol[] {
  const symbols: ParsedSymbol[] = [];
  const imports: string[] = [];
  for (const m of content.matchAll(/^\s*import\s+[^;'"]*?\s+from\s+['"]([^'"]+)['"]/gm)) {
    imports.push(m[1]);
  }
  for (const m of content.matchAll(/^\s*import\s*\(\s*['"]([^'"]+)['"]\s*\)/gm)) {
    imports.push(m[1]);
  }

  const fnRe = /export\s+(?:default\s+)?(?:async\s+)?function\s+(\w+)/g;
  for (const m of content.matchAll(fnRe)) {
    symbols.push({
      class: "",
      function: m[1],
      kind: "function",
      visibility: "public",
      static: false,
      imports: [...imports],
      startLine: lineNumber(content, m.index),
      endLine: lineNumber(content, m.index) + 30,
      docblock: docblockBefore(content, m.index),
    });
  }

  const classRe = /export\s+(?:default\s+)?(?:abstract\s+)?class\s+(\w+)/g;
  for (const m of content.matchAll(classRe)) {
    symbols.push({
      class: m[1],
      kind: "class",
      visibility: "public",
      static: false,
      imports: [...imports],
      startLine: lineNumber(content, m.index),
      endLine: lineNumber(content, m.index) + 60,
      docblock: docblockBefore(content, m.index),
    });
  }

  // 类内方法：`methodName(args) {` 或带返回类型 `methodName(args): Type {`
  // （缩进模式，排除控制流/关键字）
  const methodRe = /^\s+(?:async\s+)?(?:static\s+)?(\w+)\s*\([^)]*\)\s*(?::\s*[\w<>[\]|&, ]+\s*)?\{/gm;
  const skip = new Set([
    "if", "for", "while", "switch", "return", "catch", "finally", "function",
    "const", "let", "var", "class", "import", "export", "new", "delete", "typeof",
  ]);
  for (const m of content.matchAll(methodRe)) {
    if (skip.has(m[1])) continue;
    // 排除箭头函数/回调（`foo(bar => {` 这类前导 `=>` 或 `(` 属于调用）
    const lineStart = content.lastIndexOf("\n", m.index) + 1;
    const linePrefix = content.slice(lineStart, m.index);
    if (/[=,(]\s*$/.test(linePrefix) && !/^\s*async\s+/.test(linePrefix)) continue;
    symbols.push({
      class: "",
      function: m[1],
      kind: "method",
      visibility: "public",
      static: false,
      imports: [...imports],
      startLine: lineNumber(content, m.index),
      endLine: lineNumber(content, m.index) + 20,
      docblock: docblockBefore(content, m.index),
    });
  }
  return symbols;
}

// ── Dockerfile / Shell / env / YAML（无 docblock，纯声明） ──────────────

function extractDockerfile(content: string): ParsedSymbol[] {
  const symbols: ParsedSymbol[] = [];
  let i = 0;
  for (const m of content.matchAll(/^FROM\s+([^\s]+)/gm)) {
    symbols.push({
      class: "FROM",
      function: `from:${m[1]}`,
      kind: "method",
      visibility: "public",
      static: false,
      imports: [],
      startLine: lineNumber(content, m.index),
      endLine: lineNumber(content, m.index) + 1,
      docblock: "",
    });
    i++;
  }
  return symbols;
}

function extractShell(content: string): ParsedSymbol[] {
  const symbols: ParsedSymbol[] = [];
  for (const m of content.matchAll(/^\s*([\w-]+)\s*\(\s*\)\s*\{/gm)) {
    symbols.push({
      class: "",
      function: m[1],
      kind: "function",
      visibility: "public",
      static: false,
      imports: [],
      startLine: lineNumber(content, m.index),
      endLine: lineNumber(content, m.index) + 10,
      docblock: "",
    });
  }
  for (const m of content.matchAll(/^\s*export\s+([A-Z_][A-Z0-9_]*)=/gm)) {
    symbols.push({
      class: "",
      function: `var:${m[1]}`,
      kind: "method",
      visibility: "public",
      static: false,
      imports: [],
      startLine: lineNumber(content, m.index),
      endLine: lineNumber(content, m.index) + 1,
      docblock: "",
    });
  }
  return symbols;
}

function extractEnv(content: string): ParsedSymbol[] {
  const symbols: ParsedSymbol[] = [];
  for (const m of content.matchAll(/^\s*([A-Z_][A-Z0-9_]*)\s*=/gm)) {
    symbols.push({
      class: "",
      function: `env:${m[1]}`,
      kind: "method",
      visibility: "public",
      static: false,
      imports: [],
      startLine: lineNumber(content, m.index),
      endLine: lineNumber(content, m.index) + 1,
      docblock: "",
    });
  }
  return symbols;
}

function extractYaml(content: string): ParsedSymbol[] {
  const symbols: ParsedSymbol[] = [];
  // 顶级 key（无缩进）→ 结构声明
  for (const m of content.matchAll(/^([A-Za-z0-9_-]+):/gm)) {
    symbols.push({
      class: "",
      function: `key:${m[1]}`,
      kind: "method",
      visibility: "public",
      static: false,
      imports: [],
      startLine: lineNumber(content, m.index),
      endLine: lineNumber(content, m.index) + 1,
      docblock: "",
    });
  }
  return symbols;
}

// ── helpers ────────────────────────────────────────────────────────────

function lineNumber(content: string, index: number): number {
  return content.slice(0, index).split("\n").length;
}

/** 粗判定位某个 index 是否在类体内（正则能力极限，用于方法归属）。 */
function findEnclosingClass(content: string, index: number): string {
  const before = content.slice(0, index);
  const classes = [...before.matchAll(/\b(?:abstract\s+|final\s+)?(?:class|interface|trait)\s+(\w+)/g)];
  if (classes.length === 0) return "";
  // 最近一个未闭合的类（从后往前找，`{` 已出现）
  for (let i = classes.length - 1; i >= 0; i--) {
    const cls = classes[i];
    if (cls.index !== undefined) {
      const between = before.slice(cls.index + cls[0].length, index);
      if (between.includes("{")) return cls[1];
    }
  }
  return "";
}

