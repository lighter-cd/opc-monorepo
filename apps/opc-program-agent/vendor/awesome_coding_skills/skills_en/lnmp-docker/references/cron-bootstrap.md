# PHP Cron Bootstrap Strategy — Detailed Rules

Every LNMP project **must** include a crontab placeholder file at `docker/php/crontab`, even if no scheduled tasks are defined yet. This ensures the cron infrastructure is always in place — adding a new task is just editing one file and rebuilding.

## Required File: `docker/php/crontab`

An empty crontab placeholder (must end with a trailing newline — Debian cron silently ignores files without one):

```cron
# App cron tasks — add entries below
# Example: */5 * * * * www-data cd /var/www/html && php think schedule:run >> /dev/null 2>&1

```

## Dockerfile Rules

The **production** stage must install `cron` and package the crontab into the image:

```dockerfile
RUN apt-get update && apt-get install -y --no-install-recommends \
        cron \
        ...
    && rm -rf /var/lib/apt/lists/*

COPY docker/php/crontab /etc/cron.d/app-cron
RUN chmod 0644 /etc/cron.d/app-cron && crontab /etc/cron.d/app-cron
```

The **entrypoint** must start the cron daemon before `exec "$@"`. See: `examples/entrypoint.sh`.

## Constraints

- `cron` must be installed in the runtime `apt-get install` block (not the builder stage).
- The crontab file is packaged at build time — **do not** mount it via a volume at runtime.
- The COPY target path (`/etc/cron.d/app-cron`) can use a project-specific name, but must be under `/etc/cron.d/`.
- `chmod 0644` is mandatory — Debian cron ignores files with group-write or world-write permissions.
- The file **must** end with a trailing newline.

See: `examples/Dockerfile.php.template`
