/**
 * Prompt builders for RAG retrieval refinement (LLM rerank).
 *
 * 关键词层（tokenizer + scoreChunk）负责召回候选，但对纯中文业务描述
 * （如 "登录模块"）存在 bigram 边界稀释：相关 chunk 与噪音 chunk 得分
 * 打平、排名沉底。rerank 用一次便宜 LLM 调用按语义精排，修复排名。
 */

import type { RAGSearchResult } from "../memory/rag-store.ts";

export const RERANK_SYSTEM_PROMPT = [
  "你是代码知识库检索重排专家。",
  "给定一个查询与若干候选条目（代码 chunk 或架构事实），",
  "判断每条候选与查询的语义相关度，按相关度从高到低输出下标。",
  "只输出 JSON，不要解释。",
].join("\n");

export function buildRerankPrompt(
  query: string,
  candidates: RAGSearchResult[],
): string {
  const list = candidates
    .map((c, i) => {
      const s = c.chunk.symbols;
      const symTag = [
        s.namespace ? `ns:${s.namespace}` : "",
        s.class ? `class:${s.class}` : "",
        s.function ? `fn:${s.function}` : "",
      ]
        .filter(Boolean)
        .join(" ");
      return `${i}. [${c.chunk.type}] ${c.chunk.filePath || "(架构)"} (${c.chunk.role}) ${symTag} — ${c.chunk.summary}`;
    })
    .join("\n");
  return [
    `## 查询\n${query}`,
    "",
    "## 候选（关键词相关度初排）",
    list,
    "",
    "Task: 判断哪些候选能直接服务于该查询（回答它或指出相关代码位置），",
    "按相关度从高到低输出全部下标（完全不相关的放最后，但不要遗漏任何下标）。",
    '输出 JSON: {"ranking": [<下标>, ...]}',
  ].join("\n");
}
