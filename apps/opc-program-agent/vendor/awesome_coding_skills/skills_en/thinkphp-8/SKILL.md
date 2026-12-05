---
name: thinkphp-8
description: "Enforce mandatory project structure, configuration, and code style conventions for ThinkPHP 8 projects within the LNMP Docker environment. Covers directory layout, routing syntax, controller/model/validate naming, and key config file templates. Designed to be used together with lnmp-docker and lnmp-test skills."
---

# ThinkPHP 8 Project Standards (thinkphp-8)

## Overview

Defines **standardized directory structure, key configuration templates, and coding conventions** for ThinkPHP 8 projects in the LNMP Docker environment, ensuring consistent structure and quality across all ThinkPHP 8 projects containerized with `lnmp-docker`.

### When to Use

- Generate a complete skeleton when **creating a new ThinkPHP 8 project** in an LNMP Docker environment.
- Add missing configuration files or fix non-compliant code for existing ThinkPHP 8 projects.
- Review code for correct routing syntax, controller/model/validate naming.

### When NOT to Use

- Non-ThinkPHP frameworks (Laravel, Django, etc.).
- ThinkPHP 6 or earlier (significant structural differences).
- Docker environment setup itself — handled by the `lnmp-docker` skill.

### Companion Skills

This skill is typically used **together with** the following skills, forming the complete LNMP + ThinkPHP 8 + Testing stack:

| Skill | Responsibility |
|-------|----------------|
| `lnmp-docker` | Defines Docker environment and `src/` directory. This skill defines what goes **inside** `src/`. |
| `lnmp-test` | Provides testing conventions. Test files live in `unit_tests/` and `API_tests/` (outside `src/`). |

## Standard Operating Procedure (SOP)

When asked to create or standardize a ThinkPHP 8 project structure, strictly follow this order:

### Step 1: Create Project Directory Structure

Ensure the following complete structure exists at the project root. All PHP code **must** live inside the `src/` directory (the root that Docker `COPY`s at build time):

```
/ (project root)
└── src/                          # ← Docker COPYs to /var/www/html at build time
    ├── app/
    │   ├── common/               # shared models, services, validators (optional)
    │   ├── command/              # custom ThinkPHP console commands
    │   ├── controller/           # controllers (see naming conventions below)
    │   ├── middleware/           # custom middleware
    │   ├── model/                # models
    │   ├── service/              # service layer (business logic)
    │   └── validate/             # validators
    ├── config/                   # framework configuration files
    ├── extend/                   # extended class libraries (optional)
    ├── public/                   # web entry point + static assets
    │   ├── index.php             # web entry point
    │   └── static/               # static assets (CSS/JS/images)
    ├── route/                    # route definition files
    │   └── app.php               # main route file (use additional files if needed)
    ├── vendor/                   # Composer dependencies (build artifact, do NOT commit)
    ├── think                     # CLI entry point
    ├── composer.json             # **Must** exist here for Docker builder stage
    └── composer.lock             # build artifact
├── unit_tests/                   # unit tests (managed by lnmp-unittest)
├── API_tests/                    # API functional tests (managed by backend-apitest)
├── docker/                       # Docker configuration (managed by lnmp-docker)
├── docker-compose.yml            # environment orchestration (managed by lnmp-docker)
├── .env                          # environment variables (do NOT commit)
└── run_tests.sh                  # test runner (managed by lnmp-test)
```

> **Rule:** The `vendor/` directory is generated at build time and must **never** be committed to version control. No PHP source files exist outside `src/`.

See: `examples/index.php.template` | `examples/think.template`

### Step 2: Generate Key Configuration Files

Each configuration file below has a corresponding `.template` file for direct use.

#### 2a. Web Entry Point (`src/public/index.php`)

**Must** be minimal. Do NOT add any logic before the framework initializes (no Log calls, no custom checks).

```php
// src/public/index.php (see template for full file)
(new App())->http->run()->send();
```

See: `examples/index.php.template`

#### 2b. CLI Entry Point (`src/think`)

```php
#!/usr/bin/env php
// src/think (see template for full file)
(new App())->console->run();
```

See: `examples/think.template`

#### 2c. Logging Configuration (`src/config/log.php`)

**Must** use absolute path and realtime_write for Docker compatibility.

```php
// src/config/log.php (see template for full file)
'path' => '/var/www/html/runtime/log/',
'realtime_write' => true,
```

> **Rationale:** Absolute path avoids `runtime_path()` returning empty. `realtime_write` ensures logs are immediately visible in Docker.

See: `examples/log.php.template`

#### 2d. Database Configuration (`src/config/database.php`)

Must read from environment variables (`.env`) with defaults matching `lnmp-docker` service names:

```php
// src/config/database.php (see template for full file)
'hostname' => env('DB_HOST', 'mysql'),
'database' => env('DB_DATABASE', 'app'),
```

See: `examples/database.php.template`

#### 2e. Application Configuration (`src/config/app.php`, key settings only)

```php
// src/config/app.php (see template for full file)
'app_debug' => env('APP_DEBUG', false),
'url_route_on' => true,
'default_timezone' => 'Asia/Shanghai',
```

See: `examples/app.php.template`

#### 2f. Cache Configuration (`src/config/cache.php`)

Controls data caching (query cache, page cache, API cache). Default driver is `file`, storing cache files in `runtime/cache/`. **Must** use absolute path for Docker compatibility (same approach as `log.php`).

```php
// src/config/cache.php (see template for full file)
'default' => 'file',
'stores' => [
    'file' => [
        'path' => '/var/www/html/runtime/cache/',
    ],
],
```

See: `examples/cache.php.template`

### Step 3: Generate Route File

Generate `src/route/app.php` (see template for complete structure).

**Routing syntax rules:**
- Use `/` separator for controller/method: `Route::get('path', 'module.Controller/method');`
- **Do NOT** use `@` separator (e.g., `admin.DashboardController@stats`).
- **Do NOT** use closure-based routes for business logic (closures acceptable only for trivial test routes).
- Use `-` as word separator in route paths (e.g., `/api/admin/audit-logs`).

See: `examples/route-app.php.template`

### Step 4: Follow Coding Conventions

#### Controller Naming

- Location: `src/app/controller/` (or subdirectories like `admin/`, `teacher/`).
- Class names: PascalCase, ending with `Controller`: `AuthController`, `DashboardController`.
- Method names: camelCase: `loginPage()`, `batchImport()`, `unreadCount()`.
- Route-accessible methods use `public function`.

#### Model Naming

- Location: `src/app/model/` (or `src/app/common/model/`).
- Class names: PascalCase, matching the corresponding database table in singular form: `User`, `Journal`, `Classroom`.
- Use ThinkORM relationships (`hasMany`, `belongsTo`, etc.) for all model associations.

#### Validator Naming

- Location: `src/app/validate/` (or `src/app/common/validate/`).
- Class names: PascalCase, ending with `Validate`: `LoginValidate`, `UserValidate`.
- **Must** use the Validate class for all input validation; do NOT write inline validation in controllers.

#### Middleware

- Prefer framework built-in middleware when available.
- Custom middleware must be placed in `src/app/middleware/`.
- Register in `src/app/middleware.php` (global) or within route groups.

#### Exception Handling

- Use `app/ExceptionHandle.php` to unify JSON error responses.
- Never expose stack traces in production responses.

#### Forbidden Practices

- **Do NOT** concatenate SQL strings — use the ORM query builder or parameterized queries.
- **Do NOT** write raw PHP in templates — use the ThinkPHP template engine.
- **Do NOT** directly access `$_GET`, `$_POST`, `$_SERVER` in controller logic — use `request()` helper or `Request` injection.
- **Do NOT** call `Log::info()` or any Facade before the application is fully initialized (e.g., in `index.php` before `$app->http->run()`).

## Core Rules (Quick Reference)

- **`src/` is the sole PHP source root** — no PHP files exist outside `src/`.
- **`vendor/` is not committed** — generated at build time.
- **Routing syntax** — use `/` separator, no `@`.
- **Controllers** — `*Controller` (PascalCase), methods camelCase.
- **Models** — `*` (PascalCase, singular table name), use ORM relationships.
- **Validators** — `*Validate` (PascalCase), no inline validation.
- **Log path** — absolute `/var/www/html/runtime/log/`.
- **DB credentials** — read from environment variables, defaults matching `lnmp-docker`.

## Notes (Key Pitfalls)

- **Calling Facade too early in entry point:** `index.php` must NOT call `Log::info()` etc. before `(new App())->http->run()->send()` — the application is not initialized yet.
- **Log path resolution failure:** Relative paths may cause `runtime_path()` to return empty. **Must** use absolute path `/var/www/html/runtime/log/`.
- **Using `@` separator in routes:** ThinkPHP 6 supports `@`, but ThinkPHP 8 recommends `/` separator. Mixing them causes inconsistency.
- **Inline validation in controllers:** Violates separation of concerns, making code hard to maintain and test. Must use dedicated validator classes.
- **SQL concatenation:** Direct string concatenation introduces SQL injection risk. Always use the ORM query builder.
- **`composer.json` not under `src/`:** `lnmp-docker`'s Dockerfile runs `composer install` inside the `src/` directory. If `composer.json` is at the root instead of `src/`, the build will fail.

## Related Skills

- **`lnmp-docker`** — Provides Docker environment and `src/` directory requirements. This skill defines what goes **inside** `src/`.
- **`lnmp-unittest`** — PHP unit tests. Test files at project root `unit_tests/` (outside `src/`).
- **`backend-apitest`** — API functional tests. Test files at `API_tests/`.
- **`backend-pagetest`** — Page integration tests. Test files at `page_tests/`.
