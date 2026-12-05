# MySQL Authentication Plugin Compatibility

## Plugin Comparison

| Aspect | `caching_sha2_password` | `mysql_native_password` |
|---|---|---|
| MySQL 8.0 default | Yes | No (deprecated in 8.4+) |
| Security strength | Strong (SHA-256 + cached challenge-response) | Medium (SHA-1 double hash) |
| PHP mysqlnd support | Full (PHP 7.4+) | Full |
| PDO_MySQL support | Full | Full |
| MariaDB client CLI | Limited (requires `--get-server-public-key` or SSL) | Full |
| `default-mysql-client` (Debian) | Requires SSL or `--get-server-public-key` flag | Full |
| Docker healthcheck suitability | Poor (SSL/RSA negotiation fails in minimal containers) | Excellent (works without SSL) |
| Requires transport encryption | RSA key exchange or SSL for first connection | No |

## Recommendation

**Keep `caching_sha2_password` as the MySQL server default for all application users.** PHP-FPM's `mysqlnd` driver handles it natively.

**Create a dedicated healthcheck user using `mysql_native_password`**, for container orchestration readiness checks only. This user needs no data permissions (just `GRANT USAGE`).

### Why Not Downgrade the Server Default?

Changing `default_authentication_plugin=mysql_native_password` in `my.cnf` would weaken security for all users just to accommodate CLI tools. The right approach is to use the weaker plugin only where strictly necessary (healthcheck), keeping the stronger default everywhere else.

## Healthcheck User SQL

Place the following at the top of `docker/mysql/init.sql`, before any schema creation:

```sql
-- Healthcheck user for container orchestration (uses mysql_native_password for CLI compatibility)
CREATE USER IF NOT EXISTS '${HEALTHCHECK_USER}'@'%'
    IDENTIFIED WITH mysql_native_password BY '${HEALTHCHECK_PASSWORD}';
GRANT USAGE ON *.* TO '${HEALTHCHECK_USER}'@'%';
FLUSH PRIVILEGES;
```

In practice, since MySQL `init.sql` does not support environment variable substitution, use literal values matching `.env` defaults:

```sql
CREATE USER IF NOT EXISTS 'healthcheck'@'%'
    IDENTIFIED WITH mysql_native_password BY 'healthcheck_pass';
GRANT USAGE ON *.* TO 'healthcheck'@'%';
FLUSH PRIVILEGES;
```

Then ensure `.env` contains:

```env
HEALTHCHECK_USER=healthcheck
HEALTHCHECK_PASSWORD=healthcheck_pass
```

## Entrypoint Healthcheck Pattern

In the PHP-FPM container's entrypoint script, use the healthcheck user to wait for MySQL readiness:

```bash
until mysql -h"$DB_HOST" -u"$HEALTHCHECK_USER" -p"$HEALTHCHECK_PASSWORD" \
    -e "SELECT 1" --connect-timeout=5 --protocol=tcp 2>/dev/null; do
    echo "Waiting for MySQL..."
    sleep 2
done
```

This tests actual query execution (application-level check), not just TCP port availability.
