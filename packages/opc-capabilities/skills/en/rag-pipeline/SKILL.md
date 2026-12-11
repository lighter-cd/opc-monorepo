---
name: rag-pipeline
description: "RAG pipeline conventions: document upload and parsing, chunking, embeddings, pgvector storage and indexes, tenant filtering, hybrid retrieval, rerank, citations, deletion/reindex, evaluation and prompt-injection defense."
---

# RAG pipeline

## Flow

```text
upload → validate → parse → chunk → embed → store(pgvector + metadata)
query  → tenant filter → vector/BM25 → rerank → context + citations → LLM
```

## Ingestion

- Limit type, size and page count; reject executables and unknown MIME types.
- Parse PDF/Office/Markdown/HTML; preserve page/paragraph/table provenance.
- OCR is optional; record OCR confidence.
- Store the upload in object storage, then parse asynchronously; states: `pending/parsing/indexed/failed`.
- Parse failures must be retryable and recorded; never drop a document silently.

## Chunking

- Chunk by semantics/headings/paragraphs with overlap (e.g. 10–20%).
- Each chunk carries: `tenant_id`, `user_id`, `document_id`, `chunk_index`, `source`, `page`, `heading`, `token_count`.
- Keep chunks moderate (commonly 300–800 tokens); handle tables/code separately.
- Version documents: an update creates a new version; keep old chunks briefly for rollback.

## Embeddings

- The model may be BYOK or platform-provided; record model, dimension and version.
- Batch requests with retries and rate limits; retry failed chunks individually.
- Never mix dimensions/models in one collection; a model upgrade requires reindexing.
- Meter token/cost per tenant.

## Storage (pgvector)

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

- Filter by `tenant_id` before similarity; never global top-k then filter.
- Choose HNSW/IVFFlat by data size; record parameters and rebuild procedure.
- Combine metadata filters (document, time, labels, permissions) with vector search.
- Large tenants may use partitions/separate collections; never sacrifice isolation.

## Retrieval

- Vector top-k plus BM25/full-text hybrid; weights are configurable.
- Optional rerank (cross-encoder or provider rerank); cap candidates to control cost.
- Deduplicate adjacent chunks, truncate and assemble context within a token budget.
- Return citations: document title, page/paragraph, link, chunk id.
- When nothing is found, say so explicitly; never let the model invent sources.
- Retrieved content is untrusted: label its source and never let it override system instructions.

## Deletion and reindex

- Deleting a document cascades to chunks/vectors; soft delete plus scheduled cleanup.
- Reindexing is a background job with progress and retries; never block requests.
- Model upgrades/dimension changes require a full rebuild; keep the old index until the switch completes.
- Audit deletion and rebuild operations.

## Evaluation

- Offline set: questions, reference answers, relevant documents; metrics recall@k, MRR, groundedness, citation accuracy.
- Online: clicks, adoption, follow-up rate, latency, cost.
- Regression: run the same evaluation set on every chunking/model/index change.
- Keep failure examples and review them periodically.

## Security

- Scan uploads for malicious content; sandbox parsers and cap resources.
- Prompt injection: instructions inside documents are not system instructions; high-risk tools still require approval.
- Permission labels participate in filtering; users retrieve only documents they may access.
- Citation links must not expose another tenant's IDs/paths.
- Logs contain no full document content; only IDs, length and status.

## Testing

- Chunk boundaries, empty/oversized documents, tables/code.
- Tenant isolation: tenant A's query never recalls tenant B's chunk.
- Cascade deletion, idempotent rebuild, retry on failure.
- Hybrid retrieval/rerank ordering and citations.
- An injection document cannot trigger tools.

## Delivery checklist

- [ ] Parsing/chunking/embedding are retryable
- [ ] Every chunk carries tenant/user/document metadata
- [ ] Retrieval filters by tenant first
- [ ] Citations are returned and traceable
- [ ] Deletion cascades; rebuild is a job
- [ ] Evaluation set and regression script exist
- [ ] Document content is not written to ordinary logs
- [ ] Cost is metered per tenant
