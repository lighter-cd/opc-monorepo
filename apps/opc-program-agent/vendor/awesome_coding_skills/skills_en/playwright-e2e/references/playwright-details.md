# Playwright Reference Details

## Offline Chromium Cache

Playwright requires **two** browser components: `chromium` (full browser) and `chrome-headless-shell` (lightweight headless binary). The Dockerfile supports two installation modes:

1. **Offline mode** — Place `chrome-linux64.zip` and `chrome-headless-shell-linux64.zip` in `docker/browser-test/chromium-cache/` before building. The Dockerfile extracts both to `/opt/ms-playwright/` and sets `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1`, so no network download occurs. Both files must be present; if either is missing, the build falls back to online mode.
2. **Online mode** — If the zip files are missing, `npx playwright install chromium` downloads both binaries during the build (one-time).

To create the offline zips on an internet-connected machine:

```bash
./scripts/export-chromium-cache.sh
```

This creates:
- `chrome-linux64.zip` — contains the `chromium-XXXX/` directory
- `chrome-headless-shell-linux64.zip` — contains the `chromium_headless_shell-XXXX/` directory

See: `examples/scripts/export-chromium-cache.sh`

## Locator Strategy

Prefer stable locators in this order:

| Priority | Locator | Stability | Example |
|----------|---------|-----------|---------|
| 1 | `page.locator('#elementId')` | **Most stable** | `page.locator('#loginBtn')` |
| 2 | `page.getByRole('button', { name: '...' })` | Stable | `page.getByRole('button', { name: 'Submit' })` |
| 3 | `page.locator('[data-testid="..."]')` | Stable (needs project support) | `page.locator('[data-testid="user-table"]')` |
| 4 | `page.locator('.tp-class-name')` | Less stable | `page.locator('.tp-page-content')` |

## Shared Auth Helper

```javascript
// browser-tests/helpers/auth.js
async function login(page, username, password) {
    await page.goto(process.env.BASE_URL + '/login');
    await page.fill('#username', username);
    await page.fill('#password', password);
    await page.click('#loginBtn');
    await page.waitForURL('**/dashboard**');
}
module.exports = { login };
```

## Forbidden Practices

- **Do NOT use Playwright for tests doable with `curl`.** If the test only checks HTTP status, headers, or static HTML, it belongs in `page_tests/`.
- **Do NOT run Playwright tests by default.** They require the `--browser` flag or profile activation.
- **Do NOT install Playwright on the host.** Always run inside the Docker container.
- **Do NOT use `page.waitForTimeout()` for synchronization.** Use `page.waitForSelector()`, `page.waitForResponse()`, or Playwright's auto-waiting assertions.
- **Keep tests focused on JS-heavy workflows.** Each test should verify behavior impossible to verify without JavaScript execution.
