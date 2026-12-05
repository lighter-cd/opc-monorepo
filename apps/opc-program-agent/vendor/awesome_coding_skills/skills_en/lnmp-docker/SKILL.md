---
name: lnmp-docker
description: "Configure and debug LNMP (Linux, Nginx, MySQL, PHP-FPM) Docker environments. Trigger when users need to set up a PHP Docker dev environment from scratch, containerize an existing PHP project (with Composer), write PHP multi-stage Dockerfiles, configure MySQL container health checks and dedicated healthcheck users, resolve MySQL 8 authentication compatibility (caching_sha2_password / mysql_native_password / Navicat legacy clients), troubleshoot PHP-FPM 502 connection errors, or configure Nginx fastcgi_param SCRIPT_FILENAME. Not applicable for non-Docker PHP/Nginx issues, non-PHP Docker stacks, or PHP unit tests."
---
<!-- SPDX-License-Identifier: GPL-2.0-only -->
<!-- Copyright (C) 2024-2026 lighter_cd@witink_frontier -->
# LNMP Docker Environment Expert
## Overview
You are an expert at building robust, production-grade LNMP Docker environments using Debian-based images and multi-stage builds.
This skill covers: MySQL 8 authentication compatibility, health checks, PHP extension strategy, build optimization, multi-project port planning, and image version management.
## Standard Operating Procedure (SOP)
When asked to set up or modify an LNMP Docker environment, strictly follow this order:

> **Backend root location.** Every artifact this skill generates (`docker-compose.yml`,
> `.env`, `src/`, `docker/`, `.dockerignore`, and the co-located test directories from
> `lnmp-unittest` / `backend-apitest` / `backend-pagetest`) lives together in the **backend
> root**. In a single-stack project that is the repository root. In a **full-stack monorepo**
> where the backend is separated from a client (`frontend/`, `mobile/`, …), the backend root
> is the `backend/` directory; create the whole stack there, so the `test` service's
> `./unit_tests` bind-mount and the sibling test suites resolve relative to that same
> directory — not the repository root.

### Step 1: Environment and Version Planning
1. First read `examples/.env` to get the defined `PHP_VERSION`, `MYSQL_VERSION`, `NGINX_VERSION` (do not ask the user).
2. Define `PROJECT_NAME` and plan host ports (`NGINX_PORT`, `MYSQL_PORT`): **Prefer values from `examples/.env`; correct only if conflict with other projects.**
3. Check and handle the `.env` file:
   - If `.env` does not exist, create it from `examples/.env`.
   - If `.env` already exists, merge content from `examples/.env` (retain existing config, add missing entries).
   - **Rule:** Never commit `.env` unless `.env.committable` exists.
### Step 2: Directory and Dockerignore Setup
1. Ensure PHP code is strictly placed in the `src/` directory (containing `composer.json`).
2. Create `docker/php`, `docker/nginx`, `docker/mysql/conf.d` directories. `docker/mysql/init.sql` will be created as a file in Step 4.
3. First read `references/dockerignore-rules.md`, then strictly follow its rules to generate `.dockerignore` (must exclude `src/runtime/`, `src/storage/`, `.git/`, etc.).
### Step 3: PHP-FPM Multi-Stage Dockerfile
1. First read `examples/Dockerfile.php.template` to understand the multi-stage build template structure, then generate `docker/php/Dockerfile` from the template.
2. Implement 4 build stages: **Builder** -> **Production (default)** -> **Test** -> **Dev**.
3. Install **unified core extensions** (`pdo`, `pdo_mysql`, `zip`, `intl`, `mbstring`, `opcache`, `bcmath`). See `references/php-extension-installation-methods.md` for extension installation strategy.
4. Handle Cron: Read `references/cron-bootstrap.md` for bootstrap strategy; read `examples/crontab.template`, then generate `docker/php/crontab` and package it into the production image.

### Step 4: MySQL Service Configuration
1. Generate the MySQL service block in `docker-compose.yml`.
2. First read `references/mysql-auth-compatibility.md` to understand authentication compatibility strategy, then implement authentication and health check logic (see **Notes** below).
3. Generate `docker/mysql/init.sql` to create the application user and healthcheck user.

### Step 5: Nginx Service Configuration
1. First read `examples/Dockerfile.nginx.template` and `examples/default.conf.template`, then generate `docker/nginx/Dockerfile` and `docker/nginx/default.conf` from the templates.
2. Read `references/nginx-config-guide.md` to ensure Nginx configuration includes: fastcgi_pass, `SCRIPT_FILENAME` (required — missing causes 502/404), `try_files` for pathinfo, security response headers, and gzip.
### Step 6: Docker Compose Assembly
1. Assemble the final `docker-compose.yml` using variables from `.env`.
2. Define mandatory volumes: `mysql_data`, `php_runtime` (ephemeral/disposable), `php_storage` (persistent).
3. Add `test` profile and `dev` override file (`docker-compose.dev.yml`).
### Step 7: Validation and Output
1. Review the generated files against the **Notes** checklist.
2. Provide the user with startup commands (e.g., `docker compose up -d`).
## Core Rules (Quick Reference)
- **Code embedding:** `COPY src/` into the image. Never mount source code in production. Only mount `runtime/` and `storage/`.
- **Extension strategy:** Core extensions are non-negotiable. Project-specific extensions are appended after the core set. Clean up `-dev` packages in the builder stage.
- **Gitignore management:** Always use `grep -qxF "$line" .gitignore || echo "$line" >> .gitignore` to append to `.gitignore`. Never overwrite.
- **Cron bootstrap:** Every project must have `docker/php/crontab` (even if empty, include trailing newline). Start the cron daemon in the production stage.
## Notes (Key Pitfalls)
- **MySQL 8 authentication:** Keep the default `caching_sha2_password`. Never downgrade at the server level. Create a dedicated `healthcheck` user with `mysql_native_password` for legacy client compatibility.
- **PHP image:** Only use Debian-based `php:${PHP_VERSION}-fpm`. There is no official `php:X.Y-fpm-slim`.
- **Volume ownership:** The entrypoint must ensure `runtime/` and `storage/` exist and are owned by `www-data` before starting PHP-FPM.
- **Nginx configuration:** `SCRIPT_FILENAME` must be set correctly in `fastcgi_param`. Missing this causes 502/404 errors.
- **Healthcheck user SQL:** Must be mounted to `/docker-entrypoint-initdb.d/` to ensure it executes on first startup only.
## Output Format
When generating a new environment, output the results in this structure:
1. List created/modified files.
2. Provide the exact `.env` configuration used.
3. Print the commands to build and start the environment.
4. Remind the user about the MySQL healthcheck user strategy.
4. Remind the user about the MySQL healthcheck user strategy.
