---
name: typescript-node
description: "Node.js 24 + TypeScript engineering conventions: ESM/NodeNext, strict mode, entrypoints and layout, config validation, errors and logging, testing, build and release. For Node backends, CLIs, workers and agent services."
---

# Node.js + TypeScript engineering conventions

## Use when

- The project has `package.json` and uses TypeScript (`tsconfig.json` or a `typescript` dependency);
- Node backends (Express/Fastify/Nest/Hono/Koa), CLIs, workers or agent services;
- Not for plain Vite frontends; see `agent-web-app` for frontend rules.

## Versions and modules

- Node.js `>= 24`; declare `"engines": { "node": ">=24" }` in `package.json`.
- ESM by default: `"type": "module"`.
- Baseline `tsconfig.json`:

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "noImplicitOverride": true,
    "noFallthroughCasesInSwitch": true,
    "verbatimModuleSyntax": true,
    "skipLibCheck": true,
    "outDir": "dist",
    "rootDir": "src"
  },
  "include": ["src/**/*.ts"]
}
```

- Do not run production with `ts-node`/`tsx`; run the built `dist/`.
- Relative imports use `.js` extensions under NodeNext; do not rely on a bundler to add them.
- Do not commit `dist/`, `node_modules/`, coverage or local `.env`.

## Suggested layout

```text
src/
  index.ts          # process entry: config, startup, signals
  server.ts         # HTTP/WS assembly
  config.ts         # env parsing and validation
  modules/          # business domains
    <domain>/
      routes.ts
      service.ts
      repository.ts
      schema.ts
  lib/              # logging, errors, http, concurrency, time
test/
  unit/
  integration/
```

- No catch-all `utils.ts`; split by responsibility.
- Layer inside a domain when it earns its keep; clarity and testability matter more than ceremony.
- Avoid barrel files that create cycles; import concrete modules.

## Config and secrets

- Read and validate every environment variable in `config.ts` (zod/valibot are fine); fail fast with a clear error.
- Never put default secrets in source; put examples in `.env.example`, keep the real `.env` local.
- Browser-visible variables only use `VITE_` / `NEXT_PUBLIC_` / `PUBLIC_` prefixes and must never hold model keys.
- Redact `authorization`, `cookie`, `api_key`, `token` and `password` in logs, error responses and telemetry.

## Errors and logging

- Define domain error types; map them to HTTP status codes and JSON error bodies in one place.
- Never return internal stack traces to clients; keep `request_id` in server logs.
- Use structured logging (pino or similar) with stable fields; do not concatenate untrusted strings.
- Async work needs timeouts, cancellation (`AbortSignal`) and bounded retries; only retry idempotent work.

## Process and concurrency

- Handle `SIGTERM`/`SIGINT`: stop accepting requests → drain in-flight work → close pools.
- Set body size, request timeouts and concurrency limits; avoid unbounded `Promise.all`.
- Move long work to a queue/worker instead of holding an HTTP request open.
- Exit codes: 0 on success, non-zero on config/startup failure.

## Testing

- Unit tests with Vitest (or `node:test`); place tests under `test/` or next to the source as `*.test.ts`.
- Integration tests should exercise real HTTP/DB (container or a faithful test double), not only mocks.
- `package.json` should at least provide:

```json
{
  "scripts": {
    "typecheck": "tsc --noEmit",
    "test": "vitest run",
    "build": "tsc -p tsconfig.json",
    "start": "node dist/index.js"
  }
}
```

- CI order: `typecheck` → `test` → `build`; all three must pass.
- Do not chase coverage with assertion-free tests; prioritize key branches, error paths and boundaries.

## Anti-patterns

- `any` as a fallback, or `@ts-ignore` hiding real problems;
- `console.log` in production instead of a logger;
- Synchronous large-file reads or blocking CPU work in request handlers;
- Secrets, connection strings or tokens in the repo or the browser bundle;
- Floating `npm install` versions instead of a committed lockfile.

## Delivery checklist

- [ ] `npm run typecheck` passes
- [ ] `npm test` passes
- [ ] `npm run build` passes and `node dist/index.js` starts
- [ ] Missing config fails fast with a clear message
- [ ] Logs contain no secrets or tokens
- [ ] `.env` is not committed; `.env.example` is complete
- [ ] The process shuts down gracefully
