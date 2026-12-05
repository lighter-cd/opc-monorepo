---
name: cronbackup-docker
description: "Add a cron-based database backup service to existing LNMP Docker projects. Covers a dedicated lightweight cron container, backup script, crontab schedule, MySQL readiness waiting, health checks, APT mirror acceleration, and environment variables. Designed to extend the lnmp-docker skill."
---

# Cron Backup Docker Service

## Pre-requisites

This skill **extends** the `lnmp-docker` skill. Before applying any changes:

1. Read the existing `docker-compose.yml` to identify service names, the network name, volume conventions, and MySQL credentials.
2. Read the `lnmp-docker` skill (`SKILL.md`) for authoritative patterns on APT mirror configuration, healthcheck user setup, and Debian-based image conventions.
3. Read `.env` and `.env.example` to locate `HEALTHCHECK_USER`, `HEALTHCHECK_PASSWORD`, `MYSQL_ROOT_PASSWORD`, `MYSQL_DATABASE`, `PROJECT_NAME`, `COMPOSE_PROJECT_NAME`, `PHP_VERSION`, and `APT_MIRROR`.

All modifications **must** be compatible with the Debian-based PHP environment used by `lnmp-docker`. No Alpine images.

## Architecture Decision

Use a **dedicated lightweight cron container** based on `php:${PHP_VERSION}-cli` instead of reusing the PHP-FPM build context. This avoids:

- Unnecessary rebuilds of the full multi-stage PHP image when only backup logic changes.
- Coupling backup infrastructure to application deployment.
- Mounting application source code (`./src`) into a container that does not need it.

The cron container installs only `mariadb-client` (for `mysqldump`), `curl`, `gzip`, and `cron`. A dedicated entrypoint script waits for MySQL readiness using the `lnmp-docker` healthcheck user, then starts the cron daemon in the foreground.

See: `references/backup-strategy.md`

## Cron Service Definition

Add a `cron` service to `docker-compose.yml`. Place it after the existing `mysql` service.

```yaml
  # --------------------------------------------------------------------------
  # Cron — scheduled database backups
  # --------------------------------------------------------------------------
  cron:
    build:
      context: ./docker/cron
      args:
        PHP_VERSION: ${PHP_VERSION:-8.2}
        APT_MIRROR: ${APT_MIRROR:-}
    image: ${PROJECT_NAME:-project}-cron:latest
    container_name: ${COMPOSE_PROJECT_NAME:-app}-cron
    entrypoint: ["/entrypoint.sh"]
    volumes:
      - ./storage:/var/www/storage
      - ./docker/cron/backup.sh:/usr/local/bin/backup.sh:ro
      - ./docker/cron/crontab:/etc/cron.d/backup-cron:ro
    environment:
      - MYSQL_HOST=mysql
      - MYSQL_PORT=3306
      - MYSQL_DATABASE=${MYSQL_DATABASE}
      - MYSQL_USER=${MYSQL_USER}
      - MYSQL_PASSWORD=${MYSQL_PASSWORD}
      - MYSQL_ROOT_PASSWORD=${MYSQL_ROOT_PASSWORD}
      - HEALTHCHECK_USER=${HEALTHCHECK_USER:-healthcheck}
      - HEALTHCHECK_PASSWORD=${HEALTHCHECK_PASSWORD}
      - BACKUP_RETENTION_DAYS=${BACKUP_RETENTION_DAYS:-30}
      - BACKUP_DIR=${BACKUP_DIR:-/var/www/storage/backups}
    depends_on:
      mysql:
        condition: service_healthy
    healthcheck:
      test: ["CMD", "pgrep", "cron"]
      interval: 30s
      timeout: 5s
      retries: 3
    networks:
      - lnmp
    restart: unless-stopped
```

**Rules:**

- **Do NOT mount `./src`.** The backup script uses `mysqldump` and `curl` only, not application code.
- **Mount `./storage`** to persist backups on the host filesystem.
- **Bind-mount `backup.sh` and `crontab` as read-only** (`:ro`) so they can be edited on the host without rebuilding the image.
- **Pass `HEALTHCHECK_USER` and `HEALTHCHECK_PASSWORD`** from `lnmp-docker` so the entrypoint can wait for MySQL without root credentials.
- **Health check** monitors the cron daemon via `pgrep cron`.
- **Network** must be `lnmp` — the same network defined by `lnmp-docker`.
- **Image name** follows the `{PROJECT_NAME}-cron` convention from `lnmp-docker`.
- **Container name** follows the `{COMPOSE_PROJECT_NAME}-cron` convention from `lnmp-docker`.

See: `examples/docker-compose.cron-snippet.yml`

## Cron Dockerfile

Create `docker/cron/Dockerfile`. This is a single-stage build based on `php:${PHP_VERSION}-cli` (not `-fpm`).

```dockerfile
ARG PHP_VERSION=8.2
FROM php:${PHP_VERSION}-cli

ARG APT_MIRROR
RUN if [ -n "$APT_MIRROR" ]; then \
        sed -i "s/deb\.debian\.org/${APT_MIRROR}/g" /etc/apt/sources.list.d/debian.sources 2>/dev/null || \
        sed -i "s/deb\.debian\.org/${APT_MIRROR}/g" /etc/apt/sources.list; \
    fi

RUN apt-get update && apt-get install -y --no-install-recommends \
        mariadb-client \
        curl \
        gzip \
        cron \
    && rm -rf /var/lib/apt/lists/*

COPY entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

ENTRYPOINT ["/entrypoint.sh"]
```

**Rules:**

- The APT mirror replacement logic is identical to `lnmp-docker`'s PHP Dockerfile — supports both DEB822 format and legacy `sources.list`.
- Use `mariadb-client` (not `default-mysql-client`) because it provides `mysqldump` and `mysqladmin` with `mysql_native_password` support out of the box on Debian.
- The `entrypoint.sh` is copied into the image at build time and set as the entrypoint.
- No PHP extensions are compiled — the CLI image is used solely for its shell environment and Debian base.

See: `examples/Dockerfile.cron`

## Cron Entrypoint Script

Create `docker/cron/entrypoint.sh`:

```bash
#!/bin/sh
set -e

# Wait for MySQL to be fully ready (using low-privilege healthcheck user)
echo "Waiting for MySQL at ${MYSQL_HOST}..."
until mysqladmin ping -h"${MYSQL_HOST}" \
    -u"${HEALTHCHECK_USER:-root}" \
    -p"${HEALTHCHECK_PASSWORD:-${MYSQL_ROOT_PASSWORD}}" \
    --silent 2>/dev/null; do
    echo "MySQL is not ready yet - waiting..."
    sleep 2
done
echo "MySQL is ready."

# Install crontab and start cron daemon in foreground
crontab /etc/cron.d/backup-cron
exec cron -f -L 2
```

**Rules:**

- Use `mysqladmin ping` with the healthcheck user for the readiness check. This matches the `lnmp-docker` pattern of using a low-privilege user for orchestration.
- Fall back to root credentials only if `HEALTHCHECK_USER` is unset.
- `cron -f` runs the daemon in the foreground so Docker can track the process.
- `-L 2` sets the log level.
- The crontab is installed from the read-only bind mount at `/etc/cron.d/backup-cron`.

See: `examples/entrypoint.sh`

## Backup Script Template

Create `docker/cron/backup.sh`:

```bash
#!/bin/bash
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-/var/www/storage/backups}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-30}"
TIMESTAMP=$(date +"%Y%m%d_%H%M%S")
BACKUP_FILE="${BACKUP_DIR}/backup_${TIMESTAMP}.sql.gz"

mkdir -p "${BACKUP_DIR}"

echo "[$(date)] Starting backup..."
if mysqldump -h "${MYSQL_HOST}" -u root -p"${MYSQL_ROOT_PASSWORD}" \
    --single-transaction --routines --triggers \
    "${MYSQL_DATABASE}" | gzip > "${BACKUP_FILE}"; then
    echo "[$(date)] Backup completed: ${BACKUP_FILE}"
    # Optional: notify application via internal API
    # curl -s -X POST "http://nginx/api/backup/log" -H "Content-Type: application/json" \
    #      -d "{\"file\":\"${BACKUP_FILE}\",\"status\":\"success\"}" || true
else
    echo "[$(date)] Backup failed!"
    exit 1
fi

# Remove backups older than retention period
find "${BACKUP_DIR}" -name "backup_*.sql.gz" -type f -mtime +${RETENTION_DAYS} -delete 2>/dev/null || true
echo "[$(date)] Backup process completed."
```

**Customization points:**

- **Dump options:** Add `--databases` for multi-database dumps, `--events` for scheduled events, or `--no-tablespaces` if the user lacks `PROCESS` privilege.
- **Notification endpoint:** Uncomment and adapt the `curl` line to POST backup results to the application.
- **Compression:** Replace `gzip` with `zstd` for faster compression if available.
- **Additional backup targets:** Add `rsync` or `rclone` steps for off-host replication.
- **Backup file naming:** The `backup_` prefix is used in the retention `find` pattern — change both together.

See: `examples/backup.sh.template`

## Crontab Template

Create `docker/cron/crontab`:

```cron
# Database backup — runs nightly at 02:00
0 2 * * * /bin/bash /usr/local/bin/backup.sh >> /var/log/backup.log 2>&1

```

**Rules:**

- The file **must** end with a trailing newline — Debian cron silently ignores files without one.
- The backup script path must match the bind-mount target in `docker-compose.yml`.
- Logs are appended to `/var/log/backup.log` inside the container; they do not persist across container restarts unless a volume is added.
- Adjust the schedule as needed (e.g., `0 */6 * * *` for every 6 hours).

See: `examples/crontab.template`

## Environment Variables

Add these variables to `.env.example` (and `.env` if present), under a `# Backup` section:

```env
# Backup
BACKUP_RETENTION_DAYS=30
BACKUP_DIR=/var/www/storage/backups
```

The following variables are already defined by `lnmp-docker` and reused by this skill — do **not** duplicate them:

- `PHP_VERSION` — used for the cron container base image.
- `APT_MIRROR` — used for Debian package mirror acceleration in the cron Dockerfile.
- `HEALTHCHECK_USER`, `HEALTHCHECK_PASSWORD` — used for MySQL readiness checks.
- `MYSQL_HOST` (hardcoded to `mysql` in compose), `MYSQL_DATABASE`, `MYSQL_USER`, `MYSQL_PASSWORD`, `MYSQL_ROOT_PASSWORD` — used by the backup script.
- `PROJECT_NAME`, `COMPOSE_PROJECT_NAME` — used for image and container naming.

## Integration with `lnmp-docker`

This skill must not duplicate or conflict with any rules from `lnmp-docker`:

- **Network:** The cron service joins the `lnmp` network, the same bridge network defined by `lnmp-docker`.
- **MySQL readiness:** The entrypoint uses `HEALTHCHECK_USER` / `HEALTHCHECK_PASSWORD` from `lnmp-docker`. The cron service also specifies `depends_on: mysql: condition: service_healthy` so Docker Compose waits for the MySQL healthcheck to pass.
- **APT mirror:** The Dockerfile applies the same `APT_MIRROR` substitution pattern as `lnmp-docker`'s PHP Dockerfile.
- **Image naming:** Follows the `${PROJECT_NAME}-cron:latest` convention.
- **Container naming:** Follows the `${COMPOSE_PROJECT_NAME}-cron` convention.
- **Volumes:** Uses `./storage` consistent with `lnmp-docker`'s PHP service storage mount.

When activated, Claude should read both `lnmp-docker` and this skill, then apply all changes to the target project.
