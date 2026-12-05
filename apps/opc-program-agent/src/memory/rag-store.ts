/**
 * RAGStore — lightweight file-based code knowledge index (NOT a vector store).
 *
 * 现状层（描述性）：只存文件路径 + 符号 + 摘要，不存源码全文、不存技能
 * 规范（skillId/skillContext 已移除——规范层与现状层彻底解耦，技能更新
 * 不再要求 RAG 重摄取）。粒度：函数/方法级（一个 chunk = 一个符号），
 * 类节点也独立成 chunk；架构事实为无文件归属的 ARCH chunk。
 *
 * Two tiers of search:
 *  1. Keyword tier — tokenize the query, match against
 *     summary/filePath/role/symbols/tags (CJK character bigrams since there
 *     are no word boundaries).
 *  2. Optional LLM rerank — pass top-N summaries to the model to re-rank
 *     (enabled by callers via rerank(); needs an LLM callback).
 *
 * 向量升级出口：exportJSONL() 导出 {id, text, metadata} 通用文档格式，
 * 字段与 Qdrant/pgvector 的 payload 索引模型对齐（namespace/class/function/
 * layer/type 均可作为过滤键），迁移 = 导出 + embedding + upsert 三步。
 */

import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export type ChunkType = "CODE" | "ARCH" | "OPS" | "PROCESS";

export interface RAGChunk {
  id: string;
  /** 层级：CODE=实现细节；ARCH=架构事实（无文件归属）；OPS=运维；PROCESS=流程。 */
  type: ChunkType;
  /** 相对项目根；ARCH 等无文件归属的 chunk 为空串。 */
  filePath: string;
  /** 结构分类（php_src, docker_nginx, test_unit…）——来自结构校准，中性。 */
  role: string;
  /** 自然语言摘要：docblock 首句（零 LLM）或 LLM 生成。 */
  summary: string;
  /** 确定性符号（解析器提取，零 LLM、零幻觉）。 */
  symbols: {
    namespace?: string;
    class?: string;
    /** 函数级：每 chunk 一个函数/方法；类节点无此字段。 */
    function?: string;
    imports?: string[];
    /** 可见度：public/protected/private；仅 method/function 节点。
     *  消费阶段 private 符号被过滤（不可被外部引用，搜它们无意义）。
     *  @see docs/agent_struct.md §6 设计分歧：private 符号不在 RAG 中索引 */
    visibility?: "public" | "protected" | "private";
  };
  /** 符号起止行（Read 精确行范围的指针）；无文件归属 chunk 为 {0,0}。 */
  lines: { start: number; end: number };
  /** 架构层分类（Controller/Service/Repository/Model…，由类名后缀推断）。 */
  layer?: string;
  /** 检索关键词：LLM 摘要路径由模型生成；docblock 直取路径用 extractTags 确定性补全（零 LLM）。 */
  tags: string[];
}

export interface RAGSearchResult {
  chunk: RAGChunk;
  score: number; // 0-1 relevance score
}

export interface RAGStats {
  totalChunks: number;
  totalFiles: number;
}

export type LLMRerankFn = (
  query: string,
  candidates: RAGSearchResult[],
) => Promise<RAGSearchResult[]>;

const STOPWORDS = new Set([
  "the", "a", "an", "and", "or", "of", "to", "in", "on", "for", "is",
  "are", "be", "was", "were", "with", "at", "by", "this", "that", "it",
  "的", "了", "是", "在", "和", "与", "为", "有", "我", "你", "它",
]);

function tokenize(text: string): string[] {
  const runs = text
    .toLowerCase()
    .split(/[^a-z0-9一-鿿]+/)
    .filter((t) => t.length > 0);

  const tokens: string[] = [];
  for (const run of runs) {
    if (/[一-鿿]/.test(run)) {
      // CJK run (no word boundaries): emit character bigrams so queries
      // like "用户注册接口" match summaries containing "用户注册".
      const chars = [...run];
      if (chars.length <= 2) {
        tokens.push(run);
      } else {
        for (let i = 0; i + 2 <= chars.length; i++) {
          tokens.push(chars.slice(i, i + 2).join(""));
        }
      }
    } else if (!STOPWORDS.has(run)) {
      tokens.push(run);
    }
  }
  return tokens;
}

/** 搜索池：summary/role/filePath/symbols/tags（type/layer 只作展示不作搜索）。 */
function searchableText(chunk: RAGChunk): string {
  const sym = chunk.symbols;
  return [
    chunk.summary,
    chunk.role,
    chunk.filePath,
    sym.namespace ?? "",
    sym.class ?? "",
    sym.function ?? "",
    ...(sym.imports ?? []),
    ...chunk.tags,
  ].join(" ");
}

function scoreChunk(queryTokens: string[], chunk: RAGChunk): number {
  const summaryText = searchableText(chunk).toLowerCase();
  const pathLower = chunk.filePath.toLowerCase();
  const symLower = [
    chunk.symbols.namespace ?? "",
    chunk.symbols.class ?? "",
    chunk.symbols.function ?? "",
  ].join(" ").toLowerCase();

  let hits = 0;
  for (const token of queryTokens) {
    if (summaryText.includes(token)) hits++;
    // Path token match is weighted higher — exact file hits matter.
    if (pathLower.includes(token)) hits += 2;
    // 符号（namespace/class/function）精确命中权重最高——函数级定位。
    if (symLower.split(/\s+/).some((s) => s.toLowerCase() === token)) hits += 3;
    // 子串命中（≥3 字符的 ASCII token）：需求常带不完整符号词
    // （如 "jsonl" 指向 exportJSONL），全等匹配不到时按半精确加分。
    else if (/^[a-z0-9]{3,}$/.test(token) && symLower.includes(token)) hits += 2;
  }
  if (hits === 0) return 0;
  return Math.min(1, hits / (queryTokens.length * 3));
}

/**
 * 确定性关键词提取（零 LLM）：docblock 直取路径的 chunk 用它补 tags，
 * 使每个 chunk 的 tags 非空——摘要关键字成为显式索引（搜索池 + exportJSONL
 * metadata 的过滤键）。ASCII 词保留原文并做 camelCase 拆词；CJK 按与
 * tokenize 一致的 bigram 拆，保证查询 token 能对齐。
 */
export function extractTags(summary: string): string[] {
  const tags = new Set<string>();
  const add = (t: string) => {
    const w = t.toLowerCase();
    if (w.length >= 2 && !STOPWORDS.has(w)) tags.add(w);
  };
  for (const m of summary.matchAll(/[a-zA-Z][a-zA-Z0-9]*/g)) {
    add(m[0]);
    for (const part of m[0].match(/[a-z0-9]+|[A-Z][a-z0-9]*/g) ?? []) {
      if (part.length >= 3) add(part); // camelCase 拆词：parsePhpFiles -> parse/php/files
    }
  }
  for (const m of summary.matchAll(/[一-鿿]+/g)) {
    const chars = [...m[0]];
    if (chars.length <= 2) add(m[0]);
    else {
      for (let i = 0; i + 2 <= chars.length; i++) add(chars.slice(i, i + 2).join(""));
    }
  }
  return [...tags].slice(0, 10);
}

/** 旧格式检测：index.json 条目含 `metadata` 键即为 v1（含 text/skillId）。 */
function isLegacyChunk(c: Record<string, unknown>): boolean {
  return "metadata" in c;
}

export class RAGStore {
  readonly ragDir: string;

  constructor(ragDir: string) {
    this.ragDir = ragDir;
  }

  private indexPath(): string {
    return join(this.ragDir, "index.json");
  }

  /** 读取全部 chunk（index.json 自包含，无独立 chunk 文件）。 */
  load(): RAGChunk[] {
    if (!existsSync(this.indexPath())) return [];
    try {
      const raw = JSON.parse(readFileSync(this.indexPath(), "utf-8")) as unknown[];
      if (raw.length > 0 && isLegacyChunk(raw[0] as Record<string, unknown>)) {
        console.warn(
          `[RAGStore] ${this.ragDir} 是旧格式（含 text/skillId），已按空索引处理——请重新 init 重建。`,
        );
        return [];
      }
      return raw as RAGChunk[];
    } catch {
      return [];
    }
  }

  private writeIndex(chunks: RAGChunk[]): void {
    mkdirSync(this.ragDir, { recursive: true });
    writeFileSync(this.indexPath(), JSON.stringify(chunks, null, 2));
  }

  /** Replace the entire index (full initialization). */
  async initIndex(chunks: RAGChunk[]): Promise<void> {
    this.writeIndex(chunks);
  }

  /** Add or replace a single chunk. */
  async upsert(chunk: RAGChunk): Promise<void> {
    const chunks = this.load();
    const idx = chunks.findIndex((c) => c.id === chunk.id);
    if (idx >= 0) chunks[idx] = chunk;
    else chunks.push(chunk);
    this.writeIndex(chunks);
  }

  /** Remove all chunks belonging to a file (incremental update). */
  async deleteByFile(filePath: string): Promise<void> {
    const chunks = this.load().filter((c) => c.filePath !== filePath);
    this.writeIndex(chunks);
  }

  /** Keyword search over the index.
   *  private 符号在消费阶段被过滤——语言语义保证其不可被外部引用，
   *  RAG 中检索它们没有工程价值（只会增加噪音）。
   *  @see docs/agent_struct.md §6 设计分歧：private 符号不在 RAG 中索引 */
  async search(query: string, topK = 5): Promise<RAGSearchResult[]> {
    const tokens = tokenize(query);
    if (tokens.length === 0) return [];
    const chunks = this.load();
    return chunks
      .filter((c) => c.symbols.visibility !== "private")
      .map((chunk) => ({ chunk, score: scoreChunk(tokens, chunk) }))
      .filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, topK);
  }

  /** Keyword search + LLM rerank for higher accuracy. */
  async searchReranked(
    query: string,
    rerank: LLMRerankFn,
    topK = 5,
  ): Promise<RAGSearchResult[]> {
    const keyword = await this.search(query, Math.max(topK * 4, 20));
    if (keyword.length === 0) return [];
    if (keyword.length <= topK) return keyword;
    // rerank 回调按语义重排全量候选（并重打排名分）；这里截断到 topK。
    return (await rerank(query, keyword)).slice(0, topK);
  }

  /**
   * Export all chunks as JSONL — one {id, text, metadata} document per line,
   * the generic document format most RAG platforms can ingest and re-embed.
   * metadata 键与 Qdrant payload 索引模型对齐（type/layer/namespace/class/
   * function/tags 均可作过滤键），迁移 = 导出 + embedding + upsert。
   */
  exportJSONL(filePath: string): void {
    const lines = this.load().map((c) =>
      JSON.stringify({
        id: c.id,
        text: `${c.summary}\n${[c.symbols.namespace, c.symbols.class, c.symbols.function]
          .filter(Boolean)
          .join(" ")}`,
        metadata: {
          type: c.type,
          role: c.role,
          filePath: c.filePath,
          namespace: c.symbols.namespace ?? "",
          class: c.symbols.class ?? "",
          function: c.symbols.function ?? "",
          visibility: c.symbols.visibility ?? "",
          layer: c.layer ?? "",
          tags: c.tags,
          lines: `${c.lines.start}-${c.lines.end}`,
        },
      }),
    );
    writeFileSync(filePath, lines.join("\n") + (lines.length ? "\n" : ""));
  }

  getAllChunks(): RAGChunk[] {
    return this.load();
  }

  getStats(): RAGStats {
    const chunks = this.load();
    const files = new Set(chunks.map((c) => c.filePath).filter(Boolean));
    return { totalChunks: chunks.length, totalFiles: files.size };
  }

  /** Wipe the entire store (used for re-initialization). */
  clear(): void {
    if (existsSync(this.ragDir)) rmSync(this.ragDir, { recursive: true, force: true });
  }

  static newChunk(args: {
    type?: ChunkType;
    filePath?: string;
    role?: string;
    summary?: string;
    symbols?: RAGChunk["symbols"];
    lines?: RAGChunk["lines"];
    layer?: string;
    tags?: string[];
    visibility?: "public" | "protected" | "private";
  }): RAGChunk {
    return {
      id: randomUUID(),
      type: args.type ?? "CODE",
      filePath: args.filePath ?? "",
      role: args.role ?? "",
      summary: args.summary ?? "",
      symbols: { ...args.symbols, visibility: args.visibility ?? args.symbols?.visibility },
      lines: args.lines ?? { start: 0, end: 0 },
      layer: args.layer,
      tags: args.tags ?? [],
    };
  }
}
