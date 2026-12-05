---
name: backend-apitest
description: "Language-agnostic API functional testing conventions using Bash and curl. Covers API test directory structure, shared helper assertions (HTTP status, JSON fields, response body), test discovery, curl-based execution, and integration with any HTTP backend."
---

# API Functional Testing (backend-apitest)

## Overview

API functional tests verify REST endpoints return correct **status codes, JSON bodies, and headers** against a live HTTP backend. They are written in **Bash + curl**, run from the **host shell**, and are completely **language-agnostic** — they work with PHP, Node.js, Python, Go, or any HTTP server.

### When to Use

- Backend contracts: route existence, authentication, authorization, CRUD operations, error codes.
- Verifying API endpoints return expected status codes and response structures.
- Regression testing after backend changes.
- CI/CD pipeline validation.

### When NOT to Use

- PHP unit logic — use `lnmp-unittest`.
- HTML page rendering — use `backend-pagetest`.
- JavaScript-heavy UI workflows — use `playwright-e2e`.

## Standard Operating Procedure (SOP)

When asked to create API functional tests for an HTTP backend, strictly follow this order:

### Step 1: Create Directory Structure and Helper File

1. Determine the **backend root** (see the note below) and ensure the `API_tests/` directory exists there. Create it if it does not.
2. Create `API_tests/helpers.sh` — shared logging, assertion, and HTTP utility functions (see Step 2).
3. Create one test script `API_tests/*_test.sh` per feature area (see Step 4).
4. Ensure `run_tests.sh` exists (optional, see `examples/run_tests.sh.template`).

> **Backend root vs. repository root.** All paths in this skill are relative to the
> **backend root** — the directory that holds `docker-compose.yml` (and, for PHP projects,
> `composer.json`). In a single-stack project that IS the repository root. In a
> **full-stack monorepo** where the backend is separated into a `backend/` directory
> (alongside `frontend/`, `mobile/`, etc.), the backend root is `backend/`; place
> `API_tests/` and `run_tests.sh` there (e.g. `backend/API_tests/`, `backend/run_tests.sh`)
> so they sit beside the `docker-compose.yml` the runner auto-starts — not at the
> repository root.

Project structure (paths are relative to the backend root):

```
<backend-root>/            # repo root for a single-stack project; backend/ for a monorepo
  docker-compose.yml
  API_tests/
    helpers.sh             # Shared functions (logging, assertions, HTTP)
    auth_test.sh           # One script per feature area
    campaign_test.sh
    ...
  run_tests.sh             # Test runner (optional)
```

> **Note:** `run_tests.sh` can combine this skill with `backend-pagetest`, `lnmp-unittest`, or `playwright-e2e`.

### Step 2: Generate helpers.sh

1. First read `examples/helpers.sh.template`, then generate `API_tests/helpers.sh`.
2. helpers.sh provides these core functions: `do_curl`, `log_pass`/`log_fail`/`log_info`, `assert_status`, `assert_body_contains`, `assert_body_not_contains`, `assert_json_field`, `assert_cookie_exists`, `print_summary`.
3. Cookie jar and cleanup trap are handled automatically — test scripts don't need to manage temp files.

See: `examples/helpers.sh.template` | `references/test-script-reference.md`

### Step 3: Configure Test Runtime Environment

1. Confirm the correct environment variable values:
   - `NGINX_PORT` — HTTP backend host port (default 8080).
   - `BASE_URL` — Base URL, each script can override individually.
   - `PROJECT_NAME` — Docker Compose project name.
2. Confirm `run_tests.sh` auto-discovers test scripts (via `find API_tests -name '*_test.sh'`).
3. Confirm the Docker auto-start logic in `run_tests.sh`:
   - If the app is unreachable and `docker-compose.yml` exists → auto `docker compose up -d`.
   - If unreachable and no `docker-compose.yml` → error out.
   - **Target constraint:** `up -d` must bring up the **app stack only** (nginx/php/mysql). The ephemeral `test` service is excluded because it declares `profiles: [test]`; the API phase must never start the unit-test container. Bring the stack up only when API tests will actually run.

See: `references/test-script-reference.md`

### Step 4: Write Test Scripts

Follow these conventions:

1. **One script per feature area** — e.g., `auth_test.sh`, `campaign_test.sh`.
2. **Source helpers.sh at top** — `source "$(dirname "$0")/helpers.sh"`.
3. **Define BASE_URL** — default `http://localhost:${NGINX_PORT:-8080}`.
4. **Use `do_curl` for all HTTP requests**, validate with assertion functions.
5. **End with `print_summary`**.
6. **Make executable** — `chmod +x API_tests/<feature>_test.sh`.

**Test script illustration:**

```bash
source "$(dirname "$0")/helpers.sh"
BASE_URL="${BASE_URL:-http://localhost:${NGINX_PORT:-8080}}"

do_curl GET "${BASE_URL}/api/users"
assert_status "200" "GET users returns 200"
assert_json_field "code" "0" "API returns code 0"

print_summary
```

See: `examples/api-test-template.sh` | `references/test-script-reference.md`

### Step 5: Verification

```bash
# Run all API tests
./run_tests.sh --api

# Run a specific test script
./run_tests.sh --api auth_test.sh

# Run directly (backend must be running)
./API_tests/auth_test.sh
```

See: `references/test-script-reference.md`

## Core Rules (Quick Reference)

- **Language-agnostic** — Works with any HTTP backend (PHP/Node/Python/Go).
- **Shared helpers.sh** — All scripts reference the same helper, avoiding code duplication.
- **Auto-discovery** — Scripts are auto-discovered by `find`, no hardcoded list needed.
- **`print_summary`** — Every script must end with `print_summary`.
- **Executable permission** — Every `*_test.sh` must be `chmod +x`.
- **Docker auto-start (app stack only)** — If `docker-compose.yml` exists and the app is not running, `compose up -d` the app stack (nginx/php/mysql). This must NOT start the `test` container — keep it gated behind `profiles: [test]`. Start the stack only when API tests will run.

## Notes (Key Pitfalls)

- **Backend not running:** If the app is unreachable and no `docker-compose.yml`, tests error out.
- **Wrong port:** Check the `NGINX_PORT` env var (default 8080). 404 errors often mean wrong port.
- **helpers.sh not sourced:** Each script must have `source "$(dirname "$0")/helpers.sh"` at the top.
- **Script not executable:** Forgetting `chmod +x` causes the runner to skip the script.
- **`test` service not profiled:** If the `test` service lacks `profiles: [test]`, `docker compose up -d` for the API phase also starts it — running PHPUnit (or exiting) unexpectedly inside the API run. Keep the unit-test container profile-gated so `up -d` starts the app stack only.
- **Missing post-phase cleanup:** For LNMP projects, rate limits and login locks cause cascading failures.

## Related Skills

- **`backend-pagetest`** — Page integration tests, sharing the same backend and Docker auto-start logic.
- **`lnmp-unittest`** — PHP unit tests.
- **`playwright-e2e`** — End-to-end browser tests.
- **`lnmp-docker`** — Defines the LNMP Docker environment (when used with PHP projects).
