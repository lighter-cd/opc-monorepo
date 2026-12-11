---
name: hard-constraints
description: "Hard quality constraints (runnable delivery, scope fit, engineering structure, testing, security, aesthetics) applied across planning, implementation, review and CI."
conventions:
  - "Runnable delivery: one-command startup (docker compose up, or a documented npm run dev/start) with no undeclared local paths or global variables"
  - "Scope fit: implement the requested business goal; do not silently simplify or replace core requirements"
  - "Complete delivery: ship a complete project structure and configuration, not single-file snippets"
  - "No fake core logic: do not hardcode success responses for core business behavior"
  - "Layering: backend Controller/Service/Repository, frontend component boundaries, no god components"
  - "Testing: provide unit tests and API/integration tests (directory layout follows the stack) with a one-command runner"
  - "Test evidence: report total/passed/failed; missing or non-runnable tests are not acceptable"
  - "Errors: standard HTTP status codes and JSON errors; frontend has toast/empty states"
  - "Logging: key business flows log with context; no meaningless noise"
  - "Security: validate frontend input; no SQL string concatenation; no plaintext passwords"
  - "Business closure: invariants hold (no negative inventory, no duplicate bookings, etc.)"
  - "Aesthetics: aligned layout, coherent colors, mainstream UI framework where appropriate"
---
# Hard constraints

This skill encodes non-negotiable quality constraints across seven dimensions:

1. **Hard gates** — runnability and scope fit
2. **Delivery completeness** — project structure and real logic
3. **Engineering quality** — layering and maintainability
4. **Testing** — unit tests, API tests, acceptance evidence
5. **Details** — errors, logging, security
6. **Requirement depth** — business invariants and hidden constraints
7. **Aesthetics** — visual and interaction quality

Reference: `references/considerations-en.md`.
