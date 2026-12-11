# Test Execution Guide

## Running inside Docker (Default)

Unit tests execute inside a dedicated `test` Docker service defined by the `lnmp-docker` skill:

```bash
docker compose build test
docker compose run --rm test vendor/bin/phpunit \
    --configuration /var/www/html/unit_tests/phpunit.xml --testdox
```

### Running a Single Test Class with Filter

```bash
docker compose run --rm test vendor/bin/phpunit \
    --configuration /var/www/html/unit_tests/phpunit.xml --testdox \
    --filter AuthServiceTest
```

`--filter` supports PHPUnit regex matching for class or method names:

```bash
# Match class name
--filter AuthServiceTest
# Match method name (regex)
--filter '::testLogin'
# Match namespace prefix
--filter 'Tests\\Service'
```

## Docker Mode Selection

The `lnmp-docker` skill provides two Docker environments:

| Mode | Compose Files | Use Case |
|------|---------------|----------|
| **Production** (`--prod`) | `docker-compose.yml` | Run full test suite (default, faster) |
| **Development** (`--dev`) | `docker-compose.yml` + `docker-compose.dev.yml` | Debug PHP errors, use Xdebug |

- **Just running tests** → Use Production mode. No dev overhead, faster builds.
- **Debugging PHP errors** → Use Development mode. Xdebug enabled, source code mounted live.

### Dev Mode Notes

When running unit tests with `--dev` mode:
1. PHP image uses the `dev` stage (not `test` stage), may include Xdebug.
2. `./src` is mounted as a volume — code changes take effect without rebuilding.
3. Runtime performance is slightly lower than production mode (Xdebug adds overhead even when triggered on-demand).

## Running Without Docker (Advanced)

If the project does not use Docker but has PHP installed:

```bash
cd /path/to/project
vendor/bin/phpunit --configuration unit_tests/phpunit.xml --testdox
```

### Prerequisites

- PHP 8.1+ (required by PHPUnit 10+).
- Composer has `phpunit/phpunit ^10.5` installed.
- `composer install` has been run.
- Required PHP extensions: `pdo_mysql` (if testing DB-related code), `mbstring`, `intl`.

## Integrating with `run_tests.sh`

When the project's `run_tests.sh` combines multiple testing skills, the unit test phase looks like:

```bash
# ---- Phase 1: Unit Tests ----
if [ "$RUN_UNIT" = true ]; then
    echo "--- Phase 1: Unit Tests (PHPUnit) ---"

    if [ ! -d "unit_tests" ]; then
        echo "[SKIP] unit_tests/ not found"
    else
        docker compose build test
        docker compose run --rm test vendor/bin/phpunit \
            --configuration /var/www/html/unit_tests/phpunit.xml \
            --testdox ${UNIT_FILTER:+--filter $UNIT_FILTER}
    fi
fi
```

See: `examples/run_tests.sh.template`

## Common Execution Issues

| Issue | Cause | Solution |
|-------|-------|----------|
| `Class "PHPUnit\..." not found` | Composer autoloader not included | Verify `bootstrap.php` has `require __DIR__.'/../vendor/autoload.php'` |
| `Unable to write cache` | Cache directory not writable | Set `cacheDirectory="/tmp/.phpunit.cache"` in `phpunit.xml` |
| All tests fail "could not find driver" | PDO MySQL extension not installed | Install `pdo_mysql` extension in Dockerfile |
| Browser tests timeout | Playwright running in wrong environment | Use `run_tests.sh --browser` to ensure correct container |
