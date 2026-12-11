# Page Integration Test Pattern Reference

## When to Use Page Tests (vs. API Tests)

API tests verify backend contracts (routes, status codes, JSON response bodies). Page tests verify the **user-visible experience** of server-rendered applications:

- Does `/admin/dashboard` return HTML (not a JSON 404)?
- Does the HTML contain the expected tables, buttons, and cards?
- Can a user log in and navigate to protected pages?
- Do page-initiated API calls (XHR) work with proper authentication?

If your project is a pure API (SPA frontend lives elsewhere), you likely only need API tests. If your project renders HTML on the server (ThinkPHP views, Blade templates, Twig, etc.) or uses a hybrid model (server-rendered shells + AJAX), page tests close the gap.

## The Shared `helpers.sh` Pattern

All page test scripts source `page_tests/helpers.sh`, which builds on the same conventions as `API_tests/helpers.sh` but adds page-specific capabilities:

```bash
source "$(dirname "$0")/helpers.sh"
```

### Core functions

| Function | Purpose |
|----------|---------|
| `do_curl` | Low-level curl wrapper, sets `HTTP_STATUS` and `RESPONSE_BODY` |
| `do_page_curl` | Like `do_curl` but auto-sends the `X-Token` header if `login_as` was called |
| `login_as <user> <pass>` | Authenticates against the login API, stores the token |
| `assert_status` | Checks `HTTP_STATUS` against expected value |
| `assert_content_type_html` | Checks response headers for `text/html` |
| `assert_html_contains` | Checks `RESPONSE_BODY` contains a substring |
| `assert_html_not_contains` | Checks `RESPONSE_BODY` does NOT contain a substring |
| `assert_html_element` | Checks for an HTML attribute/fragment (e.g., `id="myTable"`) |
| `assert_all_links` | Extracts all internal links from HTML, validates each returns HTTP 200 with text/html |
| `assert_json_field` | For API calls made during page workflows |
| `extract_csrf_from_html` | Extracts CSRF tokens from `<meta>` or `<input>` tags |
| `print_summary` | Prints totals and exits with correct code |

## Auto-Discovery in `run_tests.sh`

The test runner auto-discovers `*_test.sh` files in `page_tests/` using the same `find` pattern as API tests. `helpers.sh` is excluded by basename. Adding a new test requires only creating a new `*_test.sh` file and making it executable.

## Writing a New Page Test Script

1. Create `page_tests/<feature>_test.sh`.
2. Source `helpers.sh` at the top.
3. Define `BASE_URL` (default: `http://localhost:${NGINX_PORT:-80}`).
4. Call `login_as` if testing authenticated pages.
5. Use `do_page_curl GET "${BASE_URL}/some/page"` to fetch pages.
6. Use `assert_status`, `assert_content_type_html`, and `assert_html_contains` to verify.
7. For workflow tests, chain requests: fetch page → extract data → post form → verify result.
8. End with `print_summary`.
9. Make executable: `chmod +x page_tests/<feature>_test.sh`.

## Mandatory Link Validation

**Every page test must call `assert_all_links "$RESPONSE_BODY"` after every `do_page_curl GET` that loads an HTML page.** This is a hard constraint.

Sidebar-only link checks are insufficient — broken links can appear anywhere on a page: in-page buttons, footer links, card actions, contextual menus, breadcrumbs, etc. The `assert_all_links` function extracts all internal `href` values from the HTML response, deduplicates them, and validates each one.

```bash
# After loading any page, validate all its internal links:
do_page_curl GET "${BASE_URL}/admin/dashboard"
assert_status "200" "Dashboard returns HTTP 200"
assert_content_type_html "Dashboard Content-Type is text/html"
assert_all_links "$RESPONSE_BODY"
```

The function:
1. Extracts all `href="..."` values from the HTML.
2. Filters to internal application paths (starting with `/`, excluding `/static/`, `#`, `javascript:` URIs).
3. Deduplicates the URL list.
4. Performs an authenticated request for each link and verifies HTTP 200, `text/html` content type, and meaningful page content.
5. Reports broken links with URL, actual status, and response details.
6. Saves and restores `HTTP_STATUS` and `RESPONSE_BODY` so subsequent assertions in the caller are unaffected.

## Example: Testing a Form Workflow

```bash
# Step 1: Load the form page
do_page_curl GET "${BASE_URL}/admin/employees"
assert_status "200" "Employees page loads"
assert_html_element 'id="btnAddEmployee"' "Add button present"

# Step 2: Submit the form via the API (simulating what the JS does)
do_page_curl POST "${BASE_URL}/api/employees" \
    -H "Content-Type: application/json" \
    -d '{"first_name":"Test","last_name":"User","email":"test@example.com","hire_date":"2026-01-01","department_id":1}'
assert_status "200" "Employee created via API"

# Step 3: Reload and verify the new data appears
do_page_curl GET "${BASE_URL}/api/employees?search=test@example.com"
assert_status "200" "Employee search returns 200"
assert_body_contains "test@example.com" "New employee visible in results"
```

## Expected Output Format

Same as API tests — each assertion prints `[PASS]` or `[FAIL]`, and each script ends with a summary:

```
  [PASS] Dashboard returns HTTP 200 (HTTP 200)
  [PASS] Dashboard Content-Type is text/html
  [PASS] Dashboard has page content wrapper
  [FAIL] Analytics page has headcount card — HTML element 'id="cardHeadcount"' not found

============================================
 Results: 3 passed, 1 failed out of 4 assertions
============================================
```

The runner aggregates suite-level results into a final summary across all three phases.
