#!/bin/bash
set -e

# ============================================================================
# PHP-FPM Entrypoint
# ============================================================================

# --- Ensure runtime directories exist with correct ownership -----------------
mkdir -p /var/www/html/runtime /var/www/html/storage
chown -R www-data:www-data /var/www/html/runtime /var/www/html/storage

# --- Development mode: populate vendor and install dev dependencies ----------
if [ "$APP_ENV" = "dev" ]; then
    if [ ! -d /var/www/html/vendor ] || [ -z "$(ls -A /var/www/html/vendor 2>/dev/null)" ]; then
        if [ -d /var/www/html/vendor-baked ]; then
            echo "Populating vendor/ from pre-baked copy..."
            cp -a /var/www/html/vendor-baked/. /var/www/html/vendor/
        fi
    fi
    echo "Installing Composer dependencies (dev mode)..."
    composer install --no-interaction 2>&1 || true
fi

# --- Wait for MySQL using the low-privilege healthcheck user -----------------
if [ -n "$DB_HOST" ] && [ -n "$HEALTHCHECK_USER" ]; then
    MAX_RETRIES=${MYSQL_WAIT_RETRIES:-30}
    RETRY_INTERVAL=${MYSQL_WAIT_INTERVAL:-2}
    retry=0
    echo "Waiting for MySQL at ${DB_HOST} (max ${MAX_RETRIES} attempts)..."
    until mysql -h "$DB_HOST" -u "$HEALTHCHECK_USER" -p"$HEALTHCHECK_PASSWORD" \
        -e "SELECT 1" --connect-timeout=5 --protocol=tcp --skip-ssl 2>/dev/null; do
        retry=$((retry + 1))
        if [ "$retry" -ge "$MAX_RETRIES" ]; then
            echo "ERROR: MySQL not ready after ${MAX_RETRIES} attempts — aborting."
            exit 1
        fi
        echo "Waiting for MySQL... (${retry}/${MAX_RETRIES})"
        sleep "$RETRY_INTERVAL"
    done
    echo "MySQL is ready."
fi

# --- Start cron daemon (production only; not installed in dev stage) ---------
if command -v service >/dev/null 2>&1; then
    service cron start 2>/dev/null || cron 2>/dev/null || true
fi

# --- Hand off to php-fpm (or whatever CMD is) -------------------------------
exec "$@"
