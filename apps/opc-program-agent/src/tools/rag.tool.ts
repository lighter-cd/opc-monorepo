/**
 * Convenience wrapper around RAGStore — single import point for
 * RAG query/update operations used by the pipeline agents.
 */

import { RAGStore, type RAGChunk, type RAGSearchResult, type LLMRerankFn } from "../memory/rag-store.ts";
import { loadProjectConfig, ragDirPath } from "../memory/project-config.ts";
import { join } from "node:path";

export async function queryRag(
  ragDir: string,
  query: string,
  topK = 5,
  rerank?: LLMRerankFn,
): Promise<RAGSearchResult[]> {
  const store = new RAGStore(ragDir);
  return rerank
    ? store.searchReranked(query, rerank, topK)
    : store.search(query, topK);
}

/**
 * Project-level RAG query: multi-module aware.
 * - legacy 单模块（无 modules 字段）：回退到 projectPath 自身的 RAG 目录。
 * - 多模块（modules[]）：逐模块搜索其 RAG，结果 filePath 加模块名前缀标记来源，
 *   按 score 合并排序后取 topK。
 */
export async function queryMultiRag(
  projectPath: string,
  query: string,
  topK = 5,
  rerank?: LLMRerankFn,
): Promise<RAGSearchResult[]> {
  const config = loadProjectConfig(projectPath);
  if (!config) return [];
  if (!config.modules?.length) {
    return queryRag(ragDirPath(projectPath), query, topK, rerank);
  }

  const all: RAGSearchResult[] = [];
  for (const mod of config.modules) {
    const modPath = mod.path.startsWith("/")
      ? mod.path
      : join(projectPath, mod.path);
    const results = await queryRag(ragDirPath(modPath), query, topK, rerank);
    for (const r of results) {
      r.chunk.filePath = `${mod.name}/${r.chunk.filePath}`; // 模块名前缀标记来源
    }
    all.push(...results);
  }
  return all.sort((a, b) => b.score - a.score).slice(0, topK);
}

export async function updateRag(ragDir: string, chunks: RAGChunk[]): Promise<void> {
  const store = new RAGStore(ragDir);
  for (const chunk of chunks) {
    await store.upsert(chunk);
  }
}

export async function removeFromRag(ragDir: string, filePath: string): Promise<void> {
  const store = new RAGStore(ragDir);
  await store.deleteByFile(filePath);
}

export function ragStats(ragDir: string): { totalChunks: number; totalFiles: number } {
  return new RAGStore(ragDir).getStats();
}
