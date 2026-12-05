# CHANGELOG
- 2026-07-01 v3: Documented the Docker target constraint. `compose up -d` starts the app stack only; the browser suite runs one-off via `compose --profile browser-test run --rm browser-test`, and both the `test` and `browser-test` services stay profile-gated so `up -d` starts neither. Added a Core Rules item.
- 2026-07-01 v2: Introduced the **backend root** convention. `browser-tests/`, the `docker/browser-test/` files, and `run_tests.sh` now live in the directory that holds `docker-compose.yml` (where the `browser-test` service is defined) — the repository root for a single-stack project, or the `backend/` directory for a full-stack monorepo (backend separated from `frontend/`/`mobile/`). Updated Step 1 and the project-structure diagram accordingly.
- 2026-06-28 v1: Initial structured version
  - Created SKILL.md in SOP format (Overview → 5-step SOP → Core Rules → Notes → Related Skills)
  - Created `examples/playwright.config.js.template` — standalone configuration template
  - Created `references/playwright-details.md` — offline Chromium cache, locator strategy, forbidden practices
  - Extracted full configuration example, offline cache details, locator details from SKILL.md to templates and references
  - Aligned with lnmp-unittest, backend-apitest, backend-pagetest SOP format
