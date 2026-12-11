---
name: playwright-e2e
description: "End-to-end browser testing with Playwright for web applications. Covers Docker-based Playwright environment, test script conventions, and integration with existing LNMP testing pipelines. Activate when the user mentions Playwright, E2E, browser automation, DOM verification, real browser testing, or rendered UI proof."
---

# End-to-End Browser Testing (Playwright)

## Overview

Playwright provides real browser automation to verify JavaScript behavior, DOM state, and user flows that curl-based page tests cannot cover. While `page_tests/` verify server-rendered HTML structure and API contracts, Playwright tests execute JavaScript in a real browser engine — proving that dynamic rendering, event handlers, AJAX workflows, and DOM mutations behave correctly from the user's perspective.

### When to Use

- Critical user journeys that depend on JavaScript execution (login → dashboard → complex form submission → dynamic result rendering).
- Workflows where DOM state changes after AJAX calls.
- Interactions with rich UI components (date pickers, drag-and-drop, modals, dynamic tables).
- Verifying frontend JavaScript correctly consumes API responses and renders them into the DOM.

### When NOT to Use

- Simple page-load checks (HTTP status, Content-Type, static HTML) — use `backend-pagetest`.
- API contract testing — use `backend-apitest`.
- Anything verifiable with `curl` + HTML parsing — Playwright is slower and heavier.

## Standard Operating Procedure (SOP)

When asked to create Playwright browser tests for a web application, strictly follow this order:

### Step 1: Create Directory Structure and Base Files

1. Determine the **backend root** (see the note below) and ensure the `browser-tests/` directory exists there. Create it if it does not.
2. Create `browser-tests/package.json` (add `@playwright/test` dependency).
3. Create `browser-tests/playwright.config.js` — Playwright configuration (see Step 2).
4. Create Docker environment files: `docker/browser-test/Dockerfile.playwright`, `browser-test` service in `docker-compose.yml` (see templates).
5. Create `browser-tests/*.spec.js` test files.

> **Backend root vs. repository root.** Although these tests drive the **frontend** UI in a
> real browser, the harness is anchored to the **backend root** — the directory that holds
> `docker-compose.yml` (where the `browser-test` service is defined) and `run_tests.sh`. In
> a single-stack project that IS the repository root. In a **full-stack monorepo** where the
> backend is separated into a `backend/` directory (alongside `frontend/`, `mobile/`, etc.),
> the backend root is `backend/`; place `browser-tests/`, the `docker/browser-test/` files,
> and `run_tests.sh` there so they sit beside the `docker-compose.yml` that defines the
> `browser-test` service — not at the repository root. `baseURL` still points at the
> deployed app under test, wherever it is served.

Project structure (paths are relative to the backend root):

```
<backend-root>/           # repo root for a single-stack project; backend/ for a monorepo
  docker-compose.yml      # defines the `browser-test` service
  browser-tests/
    package.json            # Playwright dependency
    playwright.config.js    # Playwright configuration
    *.spec.js               # Test files
    helpers/
      auth.js               # Shared auth helper (optional)
  run_tests.sh            # Test runner (optional)
```

Tests run in a dedicated `browser-test` Docker service, activated only via the `--browser` flag.

See: `examples/Dockerfile.playwright.template` | `examples/docker-compose.browser-test-snippet.yml`

### Step 2: Generate Playwright Configuration

1. First read `examples/playwright.config.js.template`, then generate `browser-tests/playwright.config.js`.
2. `baseURL` reads from `process.env.BASE_URL` (default `http://localhost:8080`).
3. Chromium only (no need for cross-browser in integration tests).
4. Set timeouts: 30s for actions, 60s for tests.
5. Disable retries in CI (flaky tests must be fixed, not retried).
6. Output HTML reports to `browser-tests/test-results/`.

See: `examples/playwright.config.js.template`

### Step 3: Configure Docker Test Environment

1. Confirm the `browser-test` service in `docker-compose.yml`:
   - Uses `profiles: [browser-test]` so it does not start by default.
   - Self-built image from `docker/browser-test/Dockerfile.playwright` (based on `debian:bookworm-slim`).
   - Build args: `APT_MIRROR` (optional), `PLAYWRIGHT_CHROMIUM_CHANNEL` (default `stable`).
   - Mounts `./browser-tests` to `/app/browser-tests` inside the container.
   - Joins the project Docker network; `BASE_URL` points to the internal service name (e.g., `http://nginx`).
2. Decide Chromium installation mode based on network:
   - **Online** — Let the Dockerfile download at build time.
   - **Offline** — Place zip files in `docker/browser-test/chromium-cache/`.
3. Pre-build the image: `docker compose build browser-test`.

See: `examples/Dockerfile.playwright.template` | `references/playwright-details.md`

### Step 4: Write Test Scripts

Follow this pattern:

1. **Import Playwright** — Use `@playwright/test`.
2. **Navigate** — `page.goto(process.env.BASE_URL + '/path')`.
3. **Authenticate** — Login via UI or use a shared auth helper.
4. **Interact** — Use Playwright locators (ID > Role > data-testid > CSS class).
5. **Assert** — `expect(page.locator(...)).toBeVisible()` etc.
6. **Clean up** — Delete test data (via API or UI).

**Test script illustration:**

```javascript
const { test, expect } = require('@playwright/test');
const { login } = require('./helpers/auth');

test('user can complete simulation workflow', async ({ page }) => {
    await login(page, 'admin', 'Admin@12345');
    await page.goto(process.env.BASE_URL + '/scenarios');
    await page.locator('#runSimulationBtn').click();
    await expect(page.locator('#resultSection')).toBeVisible();
});
```

See: `examples/browser-tests/login.spec.js` | `references/playwright-details.md`

### Step 5: Verification

```bash
# Pre-build the image (one-time)
docker compose build browser-test

# Run all browser tests
./run_tests.sh --browser

# Run a specific test file
docker compose --profile browser-test run --rm browser-test \
    npx playwright test scenarios.spec.js
```

## Core Rules (Quick Reference)

- **JS-heavy workflows only** — If it can be tested with `curl`, do not use Playwright.
- **Run inside Docker** — Never install Playwright on the host.
- **`--browser` flag activation** — Does not run by default; must be explicit.
- **Limited Docker target** — the app stack (`compose up -d`: nginx/php/mysql) starts the deployed app under test, while the browser suite itself runs one-off via `compose --profile browser-test run --rm browser-test`. Both the `test` and `browser-test` services stay profile-gated, so `up -d` starts neither — each phase launches only its own target.
- **Chromium only** — No need for cross-browser testing in integration tests.
- **No `page.waitForTimeout()`** — Use `waitForSelector`, `waitForResponse`, or auto-waiting.
- **Self-contained image** — No external registry access needed after build.

## Notes (Key Pitfalls)

- **Build without `--browser` flag:** Browser tests do not run by default. CI scripts must explicitly add this flag.
- **Missing offline zip packages:** The build will attempt to download Chromium from the network. If offline, prepare the cache in advance.
- **Fragile locators:** Prefer IDs and Roles over CSS classes, which change frequently.
- **Inappropriate timeout settings:** If pages load slowly, increase `timeout` in `playwright.config.js`.
- **Installing Playwright on the host:** Never `npm install` Playwright on the host — always run inside Docker.

## Related Skills

- **`backend-apitest`** — API contract testing; the UIs Playwright verifies typically depend on these APIs.
- **`backend-pagetest`** — curl-based page tests, covering static HTML validation that Playwright doesn't need.
- **`lnmp-unittest`** — PHP unit tests.
- **`lnmp-docker`** — Defines the Docker environment and network that the `browser-test` service depends on.
