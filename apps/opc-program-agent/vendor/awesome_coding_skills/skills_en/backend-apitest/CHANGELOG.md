# CHANGELOG
- 2026-07-01 v4: Constrained the Docker target the API phase starts. Documented that `compose up -d` must bring up the **app stack only** (nginx/php/mysql), with the `test` service excluded via `profiles: [test]`; the stack starts only when API tests will run. Added the constraint to Step 3, a Core Rules item, a Notes pitfall, and a comment in `run_tests.sh.template`.
- 2026-07-01 v3: Introduced the **backend root** convention. `API_tests/` and `run_tests.sh` now live in the directory that holds `docker-compose.yml` — the repository root for a single-stack project, or the `backend/` directory for a full-stack monorepo (backend separated from `frontend/`/`mobile/`). Updated Step 1 and the project-structure diagram accordingly.
- 2026-06-28 v2: Restructured to SOP format with content separation
  - SKILL.md refactored as SOP skeleton, reduced from ~212 to 134 lines
  - Extracted full function table, run instructions, Docker auto-start, post-phase cleanup to `references/test-script-reference.md`
  - Aligned with lnmp-unittest, lnmp-docker SOP + references + templates structure
- 2026-06-27 v1: extracted from lnmp-test v9 as standalone language-agnostic API testing skill. Includes helpers.sh, test script template, auto-discovery, Docker auto-start behavior, post-phase cleanup.
