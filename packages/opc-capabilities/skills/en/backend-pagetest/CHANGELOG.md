# CHANGELOG
- 2026-07-01 v4: Constrained the Docker target the page phase starts. Documented that `compose up -d` must bring up the **app stack only** (nginx/php/mysql), with the `test` service excluded via `profiles: [test]`; the stack starts only when page tests will run. Added the constraint to Step 3, a Core Rules item, and a comment in `run_tests.sh.template`.
- 2026-07-01 v3: Introduced the **backend root** convention. `page_tests/` and `run_tests.sh` now live in the directory that holds `docker-compose.yml` — the repository root for a single-stack project, or the `backend/` directory for a full-stack monorepo (backend separated from `frontend/`/`mobile/`). Updated Step 1 and the project-structure diagram accordingly.
- 2026-06-28 v2: Restructured to SOP format with content separation
  - SKILL.md refactored as SOP skeleton, reduced from 230+ to 144 lines
  - Extracted assert_all_links internals, config variables, CSRF extraction to `references/link-validation-details.md`
  - Aligned with lnmp-unittest, backend-apitest SOP + references + templates structure
- 2026-06-27 v1: extracted from lnmp-test v9 as standalone language-agnostic page integration testing skill. Includes helpers.sh with assert_all_links (MAX_LINKS_TO_CHECK, PAGE_ROUTE_PREFIXES, current_path dedup), login_as, CSRF extraction, dashboard test template, Docker auto-start behavior.
