---
name: backend-pagetest
description: "Language-agnostic page integration testing conventions for server-rendered HTML applications using Bash and curl. Covers page test directory structure, authenticated page navigation, CSRF token extraction, mandatory all-links validation (assert_all_links), and form workflow testing."
---

# Page Integration Testing (backend-pagetest)

## Overview

Page integration tests verify that **server-rendered HTML pages** work correctly from the user's perspective. They are written in **Bash + curl**, run from the **host shell**, and are completely **language-agnostic** — they work with any framework that renders HTML server-side (ThinkPHP, Laravel, Django, Rails, ASP.NET, etc.).

### When to Use

- Verify pages return HTTP 200 with `Content-Type: text/html`.
- Check HTML contains expected elements: page titles, forms, tables, buttons, navigation.
- Validate that **every internal link on every page is reachable** (mandatory).
- Test user workflows: login → navigate → interact via simulated HTTP requests.

### When NOT to Use

- **Pure API backends** — use `backend-apitest`.
- **PHP unit logic** — use `lnmp-unittest`.
- **JavaScript-heavy UI** — use `playwright-e2e`.

### Applicability Check

- **Page tests required:** Project contains view/template directories (`views/`, `templates/`), server-side HTML rendering, or a templating engine.
- **Page tests not required:** No server-side templates, SPA frontend, or JSON-only API responses.

## Standard Operating Procedure (SOP)

When asked to create page integration tests for a server-rendered application, strictly follow this order:

### Step 1: Create Directory Structure and Helper File

1. Determine the **backend root** (see the note below) and ensure the `page_tests/` directory exists there. Create it if it does not.
2. Create `page_tests/helpers.sh` — shared HTML assertion and authentication functions (see Step 2).
3. Create one test script `page_tests/*_test.sh` per page area (see Step 4).
4. Ensure `run_tests.sh` exists (optional, see `examples/run_tests.sh.template`).

> **Backend root vs. repository root.** All paths in this skill are relative to the
> **backend root** — the directory that holds `docker-compose.yml` (and, for PHP projects,
> `composer.json`). In a single-stack project that IS the repository root. In a
> **full-stack monorepo** where the backend is separated into a `backend/` directory
> (alongside `frontend/`, `mobile/`, etc.), the backend root is `backend/`; place
> `page_tests/` and `run_tests.sh` there (e.g. `backend/page_tests/`,
> `backend/run_tests.sh`) so they sit beside the server-rendered app they exercise — not
> at the repository root.

Project structure (paths are relative to the backend root):

```
<backend-root>/             # repo root for a single-stack project; backend/ for a monorepo
  docker-compose.yml
  page_tests/
    helpers.sh                # Shared functions (login, HTML assertions, link validation)
    dashboard_test.sh         # One script per page area
    employees_test.sh
    ...
  run_tests.sh                # Test runner (optional)
```

> **Note:** `run_tests.sh` can combine this skill with `backend-apitest`, `lnmp-unittest`.

### Step 2: Generate helpers.sh

1. First read `examples/helpers.sh.template`, then generate `page_tests/helpers.sh`.
2. helpers.sh adds page-specific functions on top of the base assertion library:
   - `do_page_curl` — curl wrapper that auto-sends auth token.
   - `login_as <user> <pass>` — authenticates via login API, stores token.
   - `assert_html_contains` / `assert_html_not_contains` — HTML content assertions.
   - `assert_content_type_html` — checks Content-Type is `text/html`.
   - `assert_all_links <html> [current_path]` — **mandatory** all-links validation.
   - `extract_csrf_from_html [field_name]` — CSRF token extraction.

See: `examples/helpers.sh.template`

### Step 3: Configure Authentication and Runtime

1. Determine test user credentials and login API endpoint (default `POST ${BASE_URL}/api/auth/login`).
2. Configure `PAGE_ROUTE_PREFIXES` — set project internal route prefixes (default `/admin/ /hr/ /analyst/ /manager/ /login`).
3. Configure `MAX_LINKS_TO_CHECK` — per-call link validation limit (default 50).
4. Confirm `run_tests.sh` Docker auto-start logic is correct (if applicable). **Target constraint:** `compose up -d` must bring up the **app stack only** (nginx/php/mysql); the ephemeral `test` service stays excluded via `profiles: [test]`, and the page phase never starts the unit-test container. Bring the stack up only when page tests will actually run.

See: `references/link-validation-details.md`

### Step 4: Write Test Scripts

Follow these conventions:

1. **Source helpers.sh at top** — `source "$(dirname "$0")/helpers.sh"`.
2. **Define BASE_URL** — default `http://localhost:${NGINX_PORT:-8080}`.
3. **Call `login_as` for authenticated pages**.
4. **Use `do_page_curl` for all page requests** (auto-sends auth token).
5. **Call `assert_all_links "$RESPONSE_BODY"` after every page load** — hard constraint.
6. **End with `print_summary`**.
7. **Make executable** — `chmod +x page_tests/<feature>_test.sh`.

**Test script illustration:**

```bash
source "$(dirname "$0")/helpers.sh"
BASE_URL="${BASE_URL:-http://localhost:${NGINX_PORT:-8080}}"

# Login
login_as "admin" "Admin@12345"

# Load page + validate links
do_page_curl GET "${BASE_URL}/admin/dashboard"
assert_status "200" "Dashboard loads"
assert_all_links "$RESPONSE_BODY" "/admin/dashboard"

print_summary
```

See: `examples/dashboard_test.sh.template` | `references/link-validation-details.md`

### Step 5: Verification

```bash
# Run all page tests
./run_tests.sh --page

# Run a specific test script
./run_tests.sh --page dashboard_test.sh

# Run directly (backend must be running)
./page_tests/dashboard_test.sh
```

See: `examples/run_tests.sh.template`

## Core Rules (Quick Reference)

- **`assert_all_links` is a hard constraint** — must be called after every page load. Omitting it is a test gap.
- **`login_as` + `do_page_curl`** — authentication is handled automatically, no manual token management.
- **`BASE_URL`** — default port 8080, overridable via `NGINX_PORT` env var.
- **Limited Docker target** — the page phase brings up the **app stack only** (`compose up -d`: nginx/php/mysql); the `test` service must stay excluded via `profiles: [test]`. Start the stack only when page tests will run.
- **`PAGE_ROUTE_PREFIXES`** — controls which paths are treated as "internal pages" for link validation.
- **CSRF extraction** — use `extract_csrf_from_html` for form submission workflows.

## Notes (Key Pitfalls)

- **Missing `assert_all_links`:** Most common test gap. Every `do_page_curl GET` must be followed by link validation.
- **Session terminated by `/logout`:** helpers.sh automatically excludes `/logout` paths.
- **Link timeout:** Set `MAX_LINKS_TO_CHECK` when pages have many links.
- **Authentication failure:** Verify credentials and API endpoint match the project configuration.
- **False positive non-HTML:** If links point to API endpoints instead of pages, adjust `PAGE_ROUTE_PREFIXES`.
- **CSRF extraction failure:** Check the field name parameter matches `<input name="...">`.

## Related Skills

- **`backend-apitest`** — API functional tests, sharing the same backend and Docker auto-start logic. Page tests often validate API dependency endpoints too.
- **`lnmp-unittest`** — PHP unit tests.
- **`playwright-e2e`** — end-to-end browser tests, covering JS-heavy workflows that curl cannot test.
