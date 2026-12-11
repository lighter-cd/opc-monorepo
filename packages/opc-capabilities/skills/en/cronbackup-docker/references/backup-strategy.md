# Backup Strategy Reference

## Why a Dedicated Container

The cron backup service uses a separate lightweight container (`php:${PHP_VERSION}-cli`) instead of adding backup logic to the PHP-FPM service. The reasons:

1. **Build independence.** Changing the backup script or schedule does not trigger a rebuild of the full multi-stage PHP image. The cron Dockerfile installs four packages (`mariadb-client`, `curl`, `gzip`, `cron`) in a single layer — builds complete in seconds.

2. **Separation of concerns.** The PHP-FPM container runs application code. The cron container runs system maintenance tasks. Mixing them means a failed backup cron process could interfere with FPM, or vice versa.

3. **Minimal attack surface.** The cron container has no PHP extensions, no Composer dependencies, and no application source code. If compromised, the blast radius is limited to the backup directory and MySQL credentials.

4. **No source mount needed.** The backup script uses `mysqldump` and optionally `curl`. It never touches application PHP files. Mounting `./src` into the cron container would create an unnecessary dependency and potential permission conflicts.

## MySQL Readiness

The entrypoint script waits for MySQL before starting the cron daemon:

```
mysqladmin ping -h"${MYSQL_HOST}" -u"${HEALTHCHECK_USER}" -p"${HEALTHCHECK_PASSWORD}" --silent
```

This uses the low-privilege `healthcheck` user created by `lnmp-docker`'s `init.sql`. The user has `USAGE` privileges only — it can verify MySQL is accepting connections but cannot read or modify data.

The Docker Compose `depends_on: mysql: condition: service_healthy` provides a first gate: Compose does not start the cron container until MySQL's own healthcheck passes. The entrypoint wait loop provides a second gate in case the healthcheck is stale or the MySQL service restarts.

## mysqldump Credentials

The backup script uses `root` credentials (`MYSQL_ROOT_PASSWORD`) for `mysqldump`. This is necessary because:

- `mysqldump` with `--routines` and `--triggers` requires the `TRIGGER` privilege and `SELECT` on `mysql.proc` (or `SHOW CREATE PROCEDURE` grants).
- The application user (`MYSQL_USER`) typically has only `ALL PRIVILEGES` on the application database, which does not include `SUPER` or global `TRIGGER`.
- Root access ensures the dump captures everything: data, schemas, routines, triggers, and events.

**To lock down permissions:** Create a dedicated backup user with only the privileges required:

```sql
CREATE USER 'backup'@'%' IDENTIFIED BY 'backup_pass';
GRANT SELECT, SHOW VIEW, TRIGGER, LOCK TABLES, EVENT, PROCESS ON *.* TO 'backup'@'%';
FLUSH PRIVILEGES;
```

Then change the backup script to use this user instead of root. Add `BACKUP_USER` and `BACKUP_PASSWORD` environment variables.

## Customization Points

### Retention Period

The `BACKUP_RETENTION_DAYS` environment variable (default: 30) controls how long backups are kept. The `find` command in `backup.sh` deletes files matching `backup_*.sql.gz` older than this many days.

For disk-constrained environments, reduce to 7 or 14 days. For compliance requirements, increase or add off-host replication before deletion.

### Backup Schedule

Edit `docker/cron/crontab` on the host. The change takes effect on the next container restart (the file is bind-mounted read-only). Common schedules:

- `0 2 * * *` — nightly at 02:00 (default)
- `0 */6 * * *` — every 6 hours
- `0 2 * * 1-5` — weeknights only
- `*/30 * * * *` — every 30 minutes (high-frequency, produces many files)

### Application Notification

Uncomment the `curl` block in `backup.sh` to POST backup results to the application. The request goes through the Nginx service on the `lnmp` network (e.g., `http://nginx/api/backup/log`). This allows the application to track backup history in the database and display it in an admin panel.

### Additional Backup Targets

Add steps after the `mysqldump` block to replicate backups:

- **Local copy:** `cp` to a second mount point for redundancy.
- **Remote sync:** `rsync` to a NAS or remote server.
- **Cloud storage:** `rclone copy` to S3, GCS, or MinIO (requires `rclone` installed in the Dockerfile).

### Compression

The default uses `gzip` for broad compatibility. For faster compression with similar ratios, replace with `zstd`:

```bash
mysqldump ... | zstd -T0 > "${BACKUP_DIR}/backup_${TIMESTAMP}.sql.zst"
```

Add `zstd` to the Dockerfile's `apt-get install` line and update the retention `find` pattern to match `*.sql.zst`.

## APT Mirror Acceleration

The cron Dockerfile accepts the same `APT_MIRROR` build argument as `lnmp-docker`'s PHP Dockerfile. When building behind a firewall or in a region with slow access to `deb.debian.org`, set `APT_MIRROR` in `.env`:

```env
APT_MIRROR=mirrors.aliyun.com
```

The Dockerfile replaces `deb.debian.org` in the package source configuration with the specified mirror, supporting both the DEB822 format (Debian Bookworm and later) and the legacy `sources.list` format (older releases).
