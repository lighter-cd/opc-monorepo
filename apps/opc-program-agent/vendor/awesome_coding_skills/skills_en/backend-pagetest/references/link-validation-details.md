# Mandatory Link Validation Reference

## How `assert_all_links` Works

1. Accepts HTML response body and optional current path (to skip self-references).
2. Extracts all `href="..."` values using portable `grep -oE`.
3. Filters to internal application paths only — configured via `PAGE_ROUTE_PREFIXES` (default: `/admin/`, `/hr/`, `/analyst/`, `/manager/`, `/login`).
4. Excludes static assets (`/static/`, `/assets/`, `/uploads/`), fragment anchors (`#`), `javascript:` URIs, `/logout` (would invalidate session), and external URLs.
5. Deduplicates the URL list.
6. For each URL, performs an authenticated request and verifies:
   - HTTP status is `200`.
   - `Content-Type` header contains `text/html`.
   - Response body contains meaningful page content (`tp-page-content`, `<html`, or `<body`).
7. Respects `MAX_LINKS_TO_CHECK` (default: 50) to prevent timeout on link-heavy pages.
8. Reports each broken link with URL, actual status, and response details.
9. Saves and restores `HTTP_STATUS`/`RESPONSE_BODY` so caller assertions are unaffected.

## Configuration Variables

`helpers.sh` exposes two configuration variables (set before sourcing):

```bash
# Limit link checks to prevent timeout (default: 50)
MAX_LINKS_TO_CHECK="${MAX_LINKS_TO_CHECK:-50}"

# Route prefixes treated as internal application pages
# Adjust to match your project's URL structure
PAGE_ROUTE_PREFIXES="${PAGE_ROUTE_PREFIXES:-/admin/ /hr/ /analyst/ /manager/ /login}"
```

## Common Issues

| Issue | Cause | Solution |
|-------|-------|----------|
| Many broken links | App restructured, routes changed | Run `assert_all_links` and fix reported routes |
| Timeout | Page has too many links | Set `MAX_LINKS_TO_CHECK` or narrow `PAGE_ROUTE_PREFIXES` |
| False 404s | `/logout` link invalidates session | helpers.sh automatically excludes `/logout` |
| False non-HTML | Link points to API endpoint | Adjust `PAGE_ROUTE_PREFIXES` to exclude API paths |

## CSRF Token Extraction

For form workflow tests, extract CSRF tokens from the HTML:

```bash
do_page_curl GET "${BASE_URL}/admin/employees"
extract_csrf_from_html "_token"
# CSRF_TOKEN is now set

do_page_curl POST "${BASE_URL}/api/employees" \
    -H "Content-Type: application/json" \
    -d "{\"_token\":\"${CSRF_TOKEN}\",\"name\":\"Test User\"}"
assert_status "200" "Employee created"
```

The helper searches for (in order):
1. `<meta name="csrf-token" content="...">`
2. `<input type="hidden" name="<field_name>" value="...">`
