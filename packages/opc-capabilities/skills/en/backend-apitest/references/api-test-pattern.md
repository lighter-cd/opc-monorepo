# API Test Pattern Reference

## The Shared `helpers.sh` Pattern

All API test scripts source a single `helpers.sh` file located at `API_tests/helpers.sh`. This avoids duplicating logging, assertion, and HTTP utility code across every test script and ensures a consistent output format.

Each test script begins with:

```bash
source "$(dirname "$0")/helpers.sh"
```

This provides: color constants, `log_pass()`/`log_fail()`/`log_info()` with automatic counters, `do_curl()` for HTTP requests (sets `HTTP_STATUS` and `RESPONSE_BODY`), assertion functions (`assert_status`, `assert_body_contains`, `assert_body_not_contains`, `assert_json_field`, `assert_cookie_exists`), and a `print_summary()` function that outputs totals and exits with the correct code.

## Auto-Discovery in `run_tests.sh`

The test runner does **not** maintain a hardcoded list of test scripts. Instead, it uses `find` to discover all `*_test.sh` files in `API_tests/`:

```bash
find "$API_TEST_DIR" -maxdepth 1 -name '*_test.sh' -print0
```

`helpers.sh` is excluded by checking the basename. This means adding a new test is as simple as creating a new `*_test.sh` file in `API_tests/` and making it executable — no changes to the runner needed.

## Writing a New API Test Script

1. Copy `examples/api-test-template.sh` to `API_tests/<feature>_test.sh`.
2. Replace `{{name}}`, `{{description}}`, and `{{PROJECT_NAME}}` placeholders.
3. Source `helpers.sh` at the top.
4. Define `BASE_URL` (default: `http://localhost:${NGINX_PORT:-80}`).
5. Write test cases using `do_curl` and assertion functions.
6. End with `print_summary`.
7. Make the file executable: `chmod +x API_tests/<feature>_test.sh`.

## Expected Output Format

Each test prints `[PASS]` or `[FAIL]` per assertion:

```
  [PASS] Login with valid credentials (HTTP 200)
  [FAIL] Login with wrong password — expected HTTP 401, got HTTP 200
```

Each script ends with a summary:

```
============================================
 Results: 5 passed, 1 failed out of 6 assertions
============================================
```

The runner then aggregates suite-level results (pass/fail per script) into a final summary with total/pass/fail counts and overall exit code.
