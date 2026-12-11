---
name: rag-pipeline
description: "RAG 管道规范：文档上传与解析、分块、Embedding、pgvector 存储与索引、租户过滤、混合检索、Rerank、引用、删除/重建、评估与 prompt injection 防护。"
---

# RAG 管道

## 流程

```text
upload → validate → parse → chunk → embed → store(pgvector + metadata)
query  → tenant filter → vector/BM25 → rerank → context + citations → LLM
```

## 文档接入

- 限制类型、大小、页数；拒绝可执行文件和未知 MIME。
- 解析 PDF/Office/Markdown/HTML；保留页码/段落/表格来源。
- 可选 OCR；标注 OCR 置信度。
- 上传后先落对象存储，再异步解析；状态：`pending/parsing/indexed/failed`。
- 解析失败要可重试，并记录原因；不要静默丢文档。

## 分块

- 按语义/标题/段落分块，保留重叠（如 10–20%）。
- 每块带：`tenant_id`、`user_id`、`document_id`、`chunk_index`、`source`、`page`、`heading`、`token_count`。
- 块不要过大（常见 300–800 tokens）；表格/代码单独策略。
- 版本化：文档更新生成新版本，旧 chunk 可保留短期用于回滚。

## Embedding

- 模型可 BYOK 或平台提供；记录模型名、维度、版本。
- 批量请求 + 重试 + 限流；失败块单独重试。
- 同一 collection 不要混用不同维度/模型；升级要重建索引。
- 成本与 token 计入租户计量。

## 存储（pgvector）

```sql
create table rag_chunks (
  id uuid primary key,
  tenant_id uuid not null,
  user_id uuid not null,
  document_id uuid not null,
  chunk_index int not null,
  content text not null,
  embedding vector(1536) not null,
  metadata jsonb not null default '{}',
  created_at timestamptz not null default now()
);

create index on rag_chunks using hnsw (embedding vector_cosine_ops);
create index on rag_chunks (tenant_id, document_id);
```

- 先按 `tenant_id` 过滤，再算相似度；不要全局 top-k 后再过滤。
- 索引按数据量选 HNSW/IVFFlat；记录参数与重建方式。
- 元数据过滤（文档、时间、标签、权限）与向量检索组合。
- 大租户可考虑分区/独立 collection；不要牺牲隔离。

## 检索

- 向量 top-k + BM25/全文混合；权重可配置。
- 可选 rerank（交叉编码器或厂商 rerank）；限制候选数控制成本。
- 去重（同文档相邻块）、截断、按 token 预算组装上下文。
- 返回引用：文档标题、页码/段落、链接、chunk id。
- 无结果时明确返回“未找到”，不要让模型编造来源。
- 检索内容是 untrusted：标注来源，不能覆盖系统指令。

## 删除与重建

- 删除文档级联删除 chunk/向量；软删除 + 定时清理。
- 重建索引有后台任务、进度、失败重试；不要阻塞请求。
- 模型升级/维度变化必须全量重建，并保留旧索引直到切换完成。
- 审计删除/重建操作。

## 评估

- 离线集：问题、标准答案、相关文档；指标 recall@k、MRR、groundedness、引用准确率。
- 在线：点击、采纳、追问率、延迟、成本。
- 回归：每次分块/模型/索引变更跑同一评估集。
- 记录失败样例，定期回看。

## 安全

- 上传文件扫描恶意内容；解析器沙箱化/限资源。
- prompt injection：文档中的指令不作为系统指令；高风险工具仍走审批。
- 权限标签参与过滤；用户只能检索自己有权访问的文档。
- 引用链接不要暴露其他租户的 ID/路径。
- 日志不记录完整文档内容；只记录 ID、长度、状态。

## 测试

- 分块边界、空文档、超长文档、表格/代码。
- 租户隔离：A 的查询不能召回 B 的 chunk。
- 删除级联、重建幂等、失败重试。
- 混合检索/rerank 的排序与引用。
- prompt injection 文档不能触发工具。

## 交付检查

- [ ] 解析/分块/embedding 可重试
- [ ] 每条 chunk 带 tenant/user/document 元数据
- [ ] 检索先过滤 tenant
- [ ] 返回引用且可追溯
- [ ] 删除级联、重建有任务
- [ ] 评估集与回归脚本
- [ ] 文档内容不写入普通日志
- [ ] 成本计入租户
