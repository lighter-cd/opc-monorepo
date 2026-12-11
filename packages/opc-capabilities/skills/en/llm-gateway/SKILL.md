---
name: llm-gateway
description: "Unified LLM gateway design: BYOK and platform keys, encrypted storage, OpenAI-compatible adapters, streaming and tool-call normalization, quota/rate limit/billing, failover, observability and key-leak tests."
---

# Unified LLM gateway

## Goal

Business code depends on one internal interface; provider differences, key source, quota, retries and billing stay inside the gateway.

```text
App → LLMGateway
       ├─ BYOK: user key (decrypt in memory) → provider
       └─ Platform: proxy pool → provider
       └─ usage/cost/rate-limit → Redis + PostgreSQL
```

## Interface

- Request: `tenantId`, `userId`, `model`, `messages`, `tools`, `stream`, `maxTokens`, `temperature`, `metadata`.
- Response: unified `content`, `toolCalls`, `usage`, `finishReason`, `providerRequestId`.
- Streaming: unified events `text_delta`, `tool_call_delta`, `usage`, `done`, `error`.
- Errors: unified `auth`, `quota`, `rate_limit`, `invalid_request`, `provider_unavailable`, `timeout`.
- Never pass raw provider errors to business code or the frontend; keep `providerRequestId` for debugging.

## Key sources

### BYOK

- Validate a submitted key with one minimal request; store only ciphertext, fingerprint, status and last-checked time.
- Never echo the key in responses, logs or the UI; show only the last few characters.
- Decrypt only in gateway memory; discard immediately and never write to Redis.
- An invalid key returns a clear error; do not silently fall back to a platform key unless the user opted in.

### Platform keys

- Store in a secret manager/KMS; isolate by environment; support multiple keys for rotation.
- A proxy pool selects by provider/region/quota; record tenant and cost per call.
- Platform keys never reach the frontend, bridge, prompt or user-visible logs.

## Encryption and storage

- Envelope encryption: a data key encrypts the payload, KMS encrypts the data key; store `ciphertext`, `iv`, `tag`, `keyVersion`.
- Each key record has `tenantId`, `userId`, `provider`, `fingerprint`, `status`, `createdAt`, `rotatedAt`.
- Support one-click rotation and revocation; revoked keys reject new requests immediately.
- Encrypt database backups; audit only the key fingerprint, never plaintext.

## Adapters

- Use one OpenAI-compatible request/response surface; adapt Anthropic/Google/etc.
- Tool calls normalize `id`, `name`, `arguments(JSON)`; streaming deltas must assemble into complete arguments.
- Streaming handles SSE framing, heartbeats, `[DONE]`, cancellation and timeouts.
- Token counting prefers provider usage; when missing, estimate locally and mark it.
- Route images/files/multimodal by a capability matrix; reject unsupported combinations early.

## Quota, rate limit and billing

- Three levels: tenant, user, key; dimensions: requests, tokens, concurrency, money.
- Redis sliding window/token bucket; exceed returns 429 + `Retry-After`; budget exceed returns 402/403.
- Bill by `provider + model + input/output tokens`; meter cache hits separately.
- Record `requestId`, `tenantId`, `userId`, `model`, `tokens`, `cost`, `latency`, `status`.
- Aggregate daily/monthly asynchronously; do not re-aggregate on every request.

## Retries and failover

- Retry only idempotent requests or safely replayable streams; never resubmit tool execution results.
- Exponential backoff + jitter; cap at 2–3 attempts; distinguish retryable (429/5xx/timeout) from non-retryable (400/401/403).
- Circuit breaker: open on repeated failures, half-open probe; avoid cascading failure.
- Model fallback is configurable; record the actual model and never pretend it was the original.
- Layer timeouts: connect, first token, total; set a separate idle timeout for streams.

## Observability

- One `requestId` per call across logs, traces and audit.
- Metrics: QPS, error rate, P50/P95 latency, first-token latency, tokens/cost, rate-limit hits.
- Do not log prompt/response bodies by default; sample and redact per tenant policy when required.
- Alerts: error rate, cost spikes, single-tenant anomalies, key validation failures, provider 5xx.

## Security

- Allow only configured provider domains; never accept an arbitrary user-supplied base URL (SSRF).
- Validate/cap `tools` schema size and count; reject oversized requests.
- Never put user keys in exceptions, trace tags or URLs.
- The frontend calls only your backend; browsers never connect directly to providers.
- Audit key fingerprint and provider, never plaintext keys.

## Testing

- Contract tests with a fake provider: normal, streaming, tool calls, error codes, timeouts.
- Quota/rate limit: concurrency, token and money boundaries; 429/402.
- Failover: 429/5xx/timeout/circuit/half-open.
- Keys: logs, errors, responses and frontend bundles contain no plaintext; rotated-out keys are rejected.
- Cost: estimation and caps when usage is missing/anomalous.

## Delivery checklist

- [ ] Business code does not import provider SDKs directly
- [ ] BYOK/platform keys are separate and stored encrypted
- [ ] Logs/errors/frontend contain no plaintext keys
- [ ] Streaming and tool calls use unified formats
- [ ] Quota/rate limit/billing are observable
- [ ] Retries apply only to idempotent requests
- [ ] Provider domain allowlist exists
- [ ] Fake-provider contract tests pass
