---
name: llm-gateway
description: "统一 LLM Gateway 设计：BYOK 与平台 key、加密存储、OpenAI 兼容适配、流式与工具调用归一化、配额/限流/计费、故障转移、可观测性与密钥泄漏测试。"
---

# 统一 LLM Gateway

## 目标

业务代码只依赖一个内部接口；厂商差异、key 来源、配额、重试和计费都在 Gateway 内处理。

```text
App → LLMGateway
       ├─ BYOK: user key (decrypt in memory) → provider
       └─ Platform: proxy pool → provider
       └─ usage/cost/rate-limit → Redis + PostgreSQL
```

## 接口设计

- 请求：`tenantId`、`userId`、`model`、`messages`、`tools`、`stream`、`maxTokens`、`temperature`、`metadata`。
- 响应：统一 `content`、`toolCalls`、`usage`、`finishReason`、`providerRequestId`。
- 流式：统一事件 `text_delta`、`tool_call_delta`、`usage`、`done`、`error`。
- 错误：统一 `auth`、`quota`、`rate_limit`、`invalid_request`、`provider_unavailable`、`timeout`。
- 不要把厂商原始错误结构直接透给业务/前端；保留 `providerRequestId` 便于排查。

## Key 来源

### BYOK

- 用户提交 key 后做一次最小校验请求；只保存密文、指纹、状态、最后校验时间。
- 响应/日志/前端永不回显 key；设置页只显示尾号。
- 解密只在 Gateway 内存；用完即弃，不写 Redis。
- key 失效时返回明确错误，不自动降级到平台 key（除非用户显式允许）。

### 平台 Key

- 放 secret manager/KMS；按环境隔离；支持多 key 轮换。
- 代理池按厂商/区域/额度选择；记录每次调用的租户与成本。
- 平台 key 不进入前端、bridge、prompt 或用户可见日志。

## 加密与存储

- 信封加密：数据 key 加密 payload，KMS 加密数据 key；存 `ciphertext`、`iv`、`tag`、`keyVersion`。
- 每条 key 记录 `tenantId`、`userId`、`provider`、`fingerprint`、`status`、`createdAt`、`rotatedAt`。
- 支持一键轮换与撤销；撤销后立即拒绝新请求。
- 数据库备份加密；审计只记录 key 指纹，不记录明文。

## 适配器

- 统一 OpenAI 兼容请求/响应；Anthropic/Google 等用 adapter 转换。
- 工具调用：统一 `id`、`name`、`arguments(JSON)`；流式增量要能拼接完整参数。
- 流式：处理 SSE 分帧、心跳、`[DONE]`、中断和超时。
- token 计数：优先用厂商 usage；缺失时用本地估算并标注。
- 图片/文件/多模态按能力矩阵路由；不支持的组合提前拒绝。

## 配额、限流与计费

- 三层：tenant、user、key；维度：请求数、token、并发、金额。
- Redis 滑动窗口/令牌桶；超出返回 429 + `Retry-After`；预算超出返回 402/403。
- 计费按 `provider + model + input/output tokens`；缓存命中单独计量。
- 记录 `requestId`、`tenantId`、`userId`、`model`、`tokens`、`cost`、`latency`、`status`。
- 日/月聚合异步落库；不要在每个请求里做重聚合。

## 重试与故障转移

- 只对幂等请求/可安全重放的流式请求重试；工具执行结果不能重复提交。
- 指数退避 + jitter；上限 2–3 次；区分可重试（429/5xx/超时）与不可重试（400/401/403）。
- 熔断：连续失败打开 circuit；半开探测；避免雪崩。
- 模型 fallback 按配置；fallback 要记录实际模型，不能伪装成原模型。
- 超时分层：连接、首 token、总时长；流式空闲超时要单独设置。

## 可观测性

- 每次调用一个 `requestId`，贯穿日志、追踪、审计。
- 指标：QPS、错误率、P50/P95 延迟、首 token 延迟、token/成本、限流命中。
- 默认不记录 prompt/回复正文；需要时按租户策略采样并脱敏。
- 告警：错误率、成本突增、单租户异常、key 校验失败、provider 5xx。

## 安全

- 只允许配置的 provider 域名；禁止用户传任意 base URL（SSRF）。
- 校验/限制 `tools` schema 大小和数量；防止超大请求。
- 不把用户 key 写进异常、追踪标签或 URL。
- 前端只调用自己的后端；不允许浏览器直连厂商。
- 审计记录 key 指纹与 provider，不记录 key 明文。

## 测试

- 用 fake provider 做契约测试：普通、流式、工具调用、错误码、超时。
- 配额/限流：并发、token、金额边界；429/402。
- 故障转移：429/5xx/超时/熔断/半开。
- 密钥：日志、错误、响应、前端 bundle 不含明文；轮换后旧 key 拒绝。
- 成本：usage 缺失/异常时的估算与上限。

## 交付检查

- [ ] 业务代码不直接 import 厂商 SDK
- [ ] BYOK/平台 key 分离，密文存储
- [ ] 日志/错误/前端无 key 明文
- [ ] 统一流式与工具调用格式
- [ ] 配额/限流/计费可观测
- [ ] 重试只作用于幂等请求
- [ ] provider 域名允许列表
- [ ] fake provider 契约测试通过
