---
name: lnmp-unittest
description: "PHP unit testing conventions with PHPUnit in LNMP Docker environments. Covers PHPUnit configuration, test directory structure, mock conventions, bootstrap setup, and integration with lnmp-docker's test service."
---

# PHP Unit Testing (lnmp-unittest)

## Overview

Unit tests verify isolated PHP classes and functions using **mocks** — no database, no I/O, no external services. They are fast, run inside a Docker `test` container, and use **PHPUnit** as the test framework.

### When to Use

- Business logic, services, transformations, validators.
- Any PHP class that can be instantiated with constructor injection and mocked dependencies.
- Verifying edge cases, exception paths, and return values.

### When NOT to Use

- Database queries, HTTP requests, filesystem operations — use `backend-apitest`.
- Server-rendered page verification — use `backend-pagetest`.

## Standard Operating Procedure (SOP)

When asked to create or configure unit tests for a PHP project, strictly follow this order:

### Step 1: Create Directory Structure and Base Files

1. Determine the **backend root** (see the note below) and ensure the `unit_tests/` directory exists there. Create it if it does not.
2. Create three base files:
   - `unit_tests/phpunit.xml` — PHPUnit configuration file (see Step 2).
   - `unit_tests/bootstrap.php` — Autoloader and framework initialization (see Step 3).
   - `run_tests.sh` — Test runner (optional, see `examples/run_tests.sh.template`).
3. Verify that `composer.json` has `"phpunit/phpunit": "^10.5"` as a dependency. Add it if missing.

> **Backend root vs. repository root.** All paths in this skill are relative to the
> **backend root** — the directory that holds `composer.json` and `docker-compose.yml`.
> In a single-stack project that IS the repository root. In a **full-stack monorepo**
> where the backend is separated into a `backend/` directory (alongside `frontend/`,
> `mobile/`, etc.), the backend root is `backend/`; place `unit_tests/` and `run_tests.sh`
> there (e.g. `backend/unit_tests/`, `backend/run_tests.sh`) so they sit beside the
> `composer.json`/`docker-compose.yml` they drive — not at the repository root.

Project structure (paths are relative to the backend root):

```
<backend-root>/             # repo root for a single-stack project; backend/ for a monorepo
  composer.json
  docker-compose.yml
  unit_tests/
    phpunit.xml             # PHPUnit configuration
    bootstrap.php           # Framework bootstrap + autoloader
    AuthServiceTest.php     # One test class per source class
    ...
  run_tests.sh              # Test runner (optional)
```

> **Note:** `run_tests.sh` can combine this skill with `backend-apitest`, `backend-pagetest`, or `playwright-e2e`. Each skill provides its own phase template.

### Step 2: Generate PHPUnit Configuration

1. First read `examples/phpunit.xml.template`, then generate `unit_tests/phpunit.xml`.
2. The `bootstrap` attribute **must** point to `bootstrap.php`.
3. Use the `<php><env>` block to inject test-specific environment variables (`ENCRYPTION_KEY`, `APP_ENV=testing`, etc.).
4. The cache directory **must** be `/tmp/.phpunit.cache` — ensuring writability under read-only volume mounts.
5. Test suite scans the current directory recursively for all `*Test.php` files.

See: `examples/phpunit.xml.template`

### Step 3: Create Bootstrap Script

1. First read `examples/bootstrap.php.template`, then generate `unit_tests/bootstrap.php`.
2. **Must** include the Composer autoloader: `require __DIR__ . '/../vendor/autoload.php';`.
3. Boot the application environment according to the framework (ThinkPHP / Laravel / other) so helper functions like `config()` and `env()` are available.

See: `examples/bootstrap.php.template`

### Step 4: Write Test Classes

Follow these conventions:

1. **One-to-one mapping** — `AuthServiceTest.php` tests `AuthService.php`.
2. **PSR-4 naming** — Namespace matches the source class; method names describe behavior (e.g., `testLoginWithValidCredentialsReturnsToken`).
3. **Test independence** — No `@depends`; no shared static/instance state.
4. **Mock real dependencies** — Never connect to real databases, HTTP endpoints, or filesystem.
5. **Data Provider** — Prefer `@dataProvider` for multi-input scenarios.

**Mock illustration:**

```php
// AuthServiceTest.php (see template for full file)
$userRepo = $this->createMock(UserRepositoryInterface::class);
$userRepo->method('findByUsername')
    ->with('admin')
    ->willReturn(new User(['password' => password_hash('secret', PASSWORD_BCRYPT)]));
$service = new AuthService($userRepo);
$token = $service->login('admin', 'secret');
$this->assertNotEmpty($token);
```

See: `examples/AuthServiceTest.php.template` | `references/unit-test-conventions.md`

### Step 5: Verification

```bash
# Run inside Docker (default) — starts ONLY the isolated `test` service
docker compose --profile test build test
docker compose --profile test run --rm test vendor/bin/phpunit \
    --configuration /var/www/html/unit_tests/phpunit.xml --testdox

# Run a single test class
docker compose --profile test run --rm test vendor/bin/phpunit --filter AuthServiceTest \
    --configuration /var/www/html/unit_tests/phpunit.xml --testdox

# Run without Docker (PHP installed locally)
vendor/bin/phpunit --configuration unit_tests/phpunit.xml --testdox
```

| Mode | Command | Use Case |
|------|---------|----------|
| **Production** (`--prod`) | `docker compose` | Run test suite (default, faster) |
| **Development** (`--dev`) | `+ docker-compose.dev.yml` | Debug PHP errors, use Xdebug |

See: `references/execution-guide.md`

## Core Rules (Quick Reference)

- **Mock real dependencies** — No database/HTTP/filesystem connections.
- **One class per test** — `AuthServiceTest.php` → `AuthService.php`.
- **No `@depends`** — Tests must run independently in any order.
- **PSR-4 naming** — Consistent namespaces; method names describe behavior.
- **`@dataProvider`** — Prefer for parameterized tests with multiple input sets.
- **Cache directory** — Must be `/tmp/.phpunit.cache` (read-only volume compatible).
- **Limited Docker target** — The unit phase starts ONLY the `test` service (`docker compose --profile test run --rm test`); it must never `up` the app stack (nginx/php/mysql). Mocked unit tests need no DB/HTTP. When merged into a combined `run_tests.sh`, run the unit phase first and do NOT gate it behind app-stack startup.

See: `references/unit-test-conventions.md`

## Notes (Key Pitfalls)

- **Bootstrap missing autoloader:** Missing `require __DIR__.'/../vendor/autoload.php'` causes "Class not found" errors.
- **Cache directory not writable:** Must be `/tmp/.phpunit.cache` or it fails under read-only volumes.
- **`@depends` misuse:** Creates implicit dependencies causing cascading failures.
- **Real database connections:** The test is no longer a "unit" test — slower and unreliable.
- **Starting the app stack for unit tests:** Running `docker compose up -d` (or gating the unit phase behind an app-reachability check) boots nginx/php/mysql that mocked unit tests never touch — slower, and it can fail on an unhealthy DB. Start only the isolated `test` container.
- **PHP version mismatch:** PHPUnit 10+ requires PHP 8.1+.

## Related Skills

- **`lnmp-docker`** — Defines the `test` service and `test` Docker stage. Required for containerized test execution.
- **`backend-apitest`** — API functional tests (curl-based).
- **`backend-pagetest`** — Page integration tests.
- **`playwright-e2e`** — End-to-end browser tests for dynamic UI workflows.
            <directory suffix="Test.php">.</directory>
        </testsuite>
    </testsuites>

</phpunit>
```

