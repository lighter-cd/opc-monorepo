# Test Script Reference

## Quick Example

```bash
#!/usr/bin/env bash
source "$(dirname "$0")/helpers.sh"

BASE_URL="${BASE_URL:-http://localhost:${NGINX_PORT:-8080}}"

echo "--- Test 1: GET endpoint ---"
do_curl GET "${BASE_URL}/api/users"
assert_status "200" "GET users returns 200"
assert_json_field "code" "0" "Response code is 0"

print_summary
```

## Assertion Function Reference

| Function | Parameters | Description |
|----------|------------|-------------|
| `do_curl` | `<method> <url> [curl args...]` | Executes curl request, sets `HTTP_STATUS` and `RESPONSE_BODY`. Auto-manages cookie jar. |
| `log_pass` | `<label>` | Prints `[PASS]` and increments counter |
| `log_fail` | `<label>` | Prints `[FAIL]` and increments counter |
| `log_info` | `<label>` | Prints `[INFO]` message |
| `assert_status` | `<expected> <label>` | Asserts `HTTP_STATUS` matches expected value |
| `assert_body_contains` | `<substring> <label>` | Asserts response body contains text |
| `assert_body_not_contains` | `<substring> <label>` | Asserts response body does not contain text |
| `assert_json_field` | `<field> <expected> <label>` | Asserts JSON response contains expected field value |
| `assert_cookie_exists` | `<name> <label>` | Asserts cookie exists in jar |
| `print_summary` | — | Prints totals, exits 0 (all pass) / 1 (any fail) |

## Running Tests

```bash
# Run all API tests
./run_tests.sh --api

# Run a specific test script
./run_tests.sh --api auth_test.sh

# Run directly (backend must be running first)
chmod +x API_tests/auth_test.sh
./API_tests/auth_test.sh
```

## Docker Auto-Start

The test runner checks app reachability before running:

1. Check via `curl http://localhost:${NGINX_PORT:-8080}/login`.
2. **If not reachable:**
   - If `docker-compose.yml` exists → `docker compose up -d` auto-start.
   - If no `docker-compose.yml` → **error out** (backend must be running).
3. If reachable → run tests immediately.

## Post-Phase Cleanup

After API tests complete, the runner performs cleanup to prevent cascading failures:

```bash
# Reset rate limits and login lockouts
docker compose exec -T php rm -f /var/www/html/runtime/cache/rate_*.json 2>/dev/null || true
docker compose exec -T mysql mysql -uroot -p"${MYSQL_ROOT_PASSWORD}" "${MYSQL_DATABASE}"     -e "DELETE FROM tp_login_attempts;" 2>/dev/null || true
```

> **Note:** Cleanup commands are PHP/LNMP-specific. For non-PHP projects, omit or replace with project-appropriate teardown.

## Test Discovery

The test runner auto-discovers test scripts using `find`:

```bash
find "API_tests" -maxdepth 1 -name '*_test.sh' -print0
```

`helpers.sh` is excluded by basename check. Adding a new test only requires creating a `*_test.sh` file and making it executable.

## Environment Variables

| Variable | Default | Purpose |
|----------|---------|---------|
| `NGINX_PORT` | `8080` | HTTP backend host port |
| `BASE_URL` | `http://localhost:${NGINX_PORT:-8080}` | Base URL, each script can override |
| `PROJECT_NAME` | `$(basename "$(pwd)")` | Docker Compose project name |
