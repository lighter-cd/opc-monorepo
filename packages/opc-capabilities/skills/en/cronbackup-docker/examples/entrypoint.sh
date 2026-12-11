#!/bin/sh
set -e

# ==========================================================================
# Cron Backup Container — Entrypoint
# ==========================================================================
# Waits for MySQL readiness, then starts the cron daemon in the foreground.
# Uses the low-privilege healthcheck user from lnmp-docker if available.
# ==========================================================================

# Wait for MySQL to be fully ready
echo "Waiting for MySQL at ${MYSQL_HOST}..."
until mysql -h"${MYSQL_HOST}" \
    -u"${HEALTHCHECK_USER:-root}" \
    -p"${HEALTHCHECK_PASSWORD:-${MYSQL_ROOT_PASSWORD}}" \
    -e "SELECT 1" --connect-timeout=5 --protocol=tcp --skip-ssl 2>/dev/null; do
    echo "MySQL is not ready yet - waiting..."
    sleep 2
done
echo "MySQL is ready."

# Install crontab from the read-only bind mount
crontab /etc/cron.d/backup-cron

# Start cron daemon in foreground so Docker can track the process
exec cron -f -L 2
