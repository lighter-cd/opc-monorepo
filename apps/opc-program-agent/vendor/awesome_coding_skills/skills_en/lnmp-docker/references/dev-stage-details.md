# Development Mode and Xdebug — Detailed Rules

The PHP Dockerfile includes a **dev** stage (`FROM builder AS dev`), dedicated to local development with step-debugging support.

## Architecture

- The `dev` stage inherits from `builder`, so all compiled PHP extensions and Composer dependencies are already present — no need to repeat build steps.
- Xdebug is installed via `pecl install xdebug && docker-php-ext-enable xdebug`. Prefers a local `.tgz` archive if available (see Phase 4 of `Dockerfile.php.template`).
- The `dev` stage copies application source code and entrypoint, but does **not** install `cron` — no scheduled tasks are needed during development.
- The `production` stage remains the default stage and is completely unaffected by this addition.

## Starting the Development Environment

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d
```

## `docker-compose.dev.yml` Override File

- Sets the PHP service build target to `dev`.
- Mounts `./src` into the container for hot-reload (code changes take effect without rebuilding).
- Mounts `docker/php/xdebug.ini` read-only for Xdebug configuration.
- Mounts `./runtime` and `./storage` as bind mounts so logs and uploads are accessible on the host.

See: `examples/docker-compose.dev.yml`

## Xdebug Configuration (`docker/php/xdebug.ini`)

- Defaults to `xdebug.start_with_request=trigger` so debugging activates on demand (via `XDEBUG_TRIGGER` cookie or header). Change to `yes` for always-on debugging — only recommended for short debugging sessions.
- Client host is set to `host.docker.internal` (Docker Desktop). On Linux without Docker Desktop, change to `172.17.0.1`.
- Logs are written to `/var/www/html/runtime/log/xdebug.log`.

See: `examples/xdebug.ini`

## Entrypoint Dev Mode Logic

When `APP_ENV=dev`, the entrypoint will:
1. Populate `vendor/` from the pre-built copy if the mounted source directory has an empty `vendor/`.
2. Run `composer install` to ensure dev dependencies are installed.

See: `examples/entrypoint.sh`
