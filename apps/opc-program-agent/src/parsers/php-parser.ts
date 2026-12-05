/**
 * PhpParser — nikic/php-parser 专有解析器（容器执行）。
 *
 * 宿主机无 PHP CLI（或版本不满足）时，通过一次性 docker 容器批量解析：
 *   docker run --rm -v <basePath>:/workspace:ro -i php-parser:latest < files.txt
 * stdin 每行一个相对 basePath 的文件路径，stdout 为单个 JSON 对象。
 *
 * 批量语义：一次容器调用解析全部 PHP 文件（数百文件毫秒级），
 * 远优于每文件一次 docker run。镜像构建见 scripts/php-parser/Dockerfile。
 */

import { spawn } from "node:child_process";
import type { ParseResult, ParsedSymbol } from "./types.ts";

/** 解析镜像名（可通过 OPC_PHP_PARSER_IMAGE 覆盖，便于离线/自建）。 */
const IMAGE = process.env.OPC_PHP_PARSER_IMAGE ?? "php-parser:latest";
/** 容器是否可用（惰性探测一次）。 */
let containerAvailable: boolean | null = null;

/** 探测解析容器是否可用（docker 存在 + 镜像已构建）。 */
export async function phpParserAvailable(): Promise<boolean> {
  if (containerAvailable !== null) return containerAvailable;
  try {
    await new Promise<void>((resolve, reject) => {
      const child = spawn("docker", ["image", "inspect", IMAGE], { stdio: "ignore" });
      child.on("error", () => reject(new Error("docker not available")));
      child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`exit ${code}`))));
    });
    containerAvailable = true;
  } catch {
    containerAvailable = false;
  }
  return containerAvailable;
}

/**
 * 批量解析 PHP 文件。
 * @param basePath 挂载到容器的项目根（绝对路径）
 * @param relPaths 相对 basePath 的 .php 文件路径列表
 * @returns filePath -> ParseResult（解析失败的文件缺席）
 */
export async function parsePhpFiles(
  basePath: string,
  relPaths: string[],
): Promise<Map<string, ParseResult>> {
  const out = new Map<string, ParseResult>();
  if (relPaths.length === 0) return out;

  const files = [...new Set(relPaths)].filter((p) => p.endsWith(".php"));
  if (files.length === 0) return out;

  return new Promise<Map<string, ParseResult>>((resolve, reject) => {
    const child = spawn(
      "docker",
      ["run", "--rm", "-v", `${basePath}:/workspace:ro`, "-i", IMAGE],
      { stdio: ["pipe", "pipe", "pipe"] },
    );
    let stdoutChunks: Buffer[] = [];
    let stderr = "";
    // 输出保护：符号 JSON 数百文件通常 <50MB，超出即判失败
    const MAX_OUTPUT = 256 * 1024 * 1024;
    const fail = (msg: string): void => {
      child.kill();
      reject(
        new Error(
          `php-parser container failed: ${msg}\n` +
            `构建镜像: docker build -f scripts/php-parser/Dockerfile -t php-parser:latest scripts/`,
        ),
      );
    };
    const timer = setTimeout(() => fail("timeout (120s)"), 120_000);
    child.stdout.on("data", (d: Buffer) => {
      // 累积原始 Buffer，最后统一解码——若对每个 chunk 单独 toString("utf-8")，
      // 横跨 chunk 边界的多字节字符会被切断成 U+FFFD（曾致 docblock 乱码）。
      stdoutChunks.push(d);
      let size = 0;
      for (const c of stdoutChunks) size += c.length;
      if (size > MAX_OUTPUT) fail("output too large");
    });
    child.stderr.on("data", (d: Buffer) => {
      stderr += d.toString("utf-8");
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      fail(err.message);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        fail(`exited ${code}: ${stderr.trim()}`);
        return;
      }
      try {
        const stdout = Buffer.concat(stdoutChunks).toString("utf-8");
        const raw = JSON.parse(stdout) as Record<string, { language?: string; symbols?: unknown[] }>;
        for (const [relPath, info] of Object.entries(raw)) {
          const symbols: ParsedSymbol[] = (info.symbols ?? [])
            .map(normalizeSymbol)
            .filter((s): s is ParsedSymbol => s !== null);
          out.set(relPath, { language: info.language ?? "php", symbols });
        }
        resolve(out);
      } catch (err) {
        fail(`bad JSON output: ${(err as Error).message}`);
      }
    });
    child.stdin.write(files.join("\n") + "\n");
    child.stdin.end();
  });
}

const SYMBOL_KINDS = new Set(["class", "interface", "trait", "method", "function"]);

/** 容器输出的符号归一化为 ParsedSymbol（容忍字段缺失）。 */
function normalizeSymbol(s: unknown): ParsedSymbol | null {
  if (!s || typeof s !== "object") return null;
  const o = s as Record<string, unknown>;
  const kind = String(o.kind ?? "method");
  const startLine = typeof o.startLine === "number" ? o.startLine : 1;
  return {
    namespace: typeof o.namespace === "string" ? o.namespace : undefined,
    class: typeof o.class === "string" ? o.class : undefined,
    function: typeof o.function === "string" ? o.function : undefined,
    // 注意：不要用 `in` 检查数组成员——它查的是下标而非值！
    kind: SYMBOL_KINDS.has(kind) ? (kind as ParsedSymbol["kind"]) : "method",
    // 类/接口/trait 节点无 visibility；只有 bridge 明确给出时才保留
    // （不再兜底为 public，避免污染枚举语义）。
    visibility:
      o.visibility === "protected" || o.visibility === "private" || o.visibility === "public"
        ? o.visibility
        : undefined,
    static: o.static === true,
    imports: Array.isArray(o.imports) ? o.imports.map(String) : [],
    startLine,
    endLine: typeof o.endLine === "number" ? o.endLine : startLine + 30,
    docblock: typeof o.docblock === "string" ? o.docblock : "",
  };
}
