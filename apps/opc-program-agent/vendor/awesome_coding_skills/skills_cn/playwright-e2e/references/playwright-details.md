# Playwright 详细参考

## 离线 Chromium 缓存

Playwright 需要**两个**浏览器组件：`chromium`（完整浏览器）和 `chrome-headless-shell`（轻量级无头二进制文件）。Dockerfile 支持两种安装模式：

1. **离线模式** —— 在构建前将 `chrome-linux64.zip` 和 `chrome-headless-shell-linux64.zip` 放入 `docker/browser-test/chromium-cache/`。Dockerfile 会将两者解压到 `/opt/ms-playwright/` 并设置 `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1`，因此不会发生网络下载。两个文件都必须存在；如果缺少任一文件，构建将回退到在线模式。
2. **在线模式** —— 如果 zip 文件缺失，`npx playwright install chromium` 将在构建过程中下载两个组件（一次性）。

要在有网络的机器上创建离线 zip 包：

```bash
./scripts/export-chromium-cache.sh
```

这会创建：
- `chrome-linux64.zip` — 包含 `chromium-XXXX/` 目录
- `chrome-headless-shell-linux64.zip` — 包含 `chromium_headless_shell-XXXX/` 目录

参考：`examples/scripts/export-chromium-cache.sh`

## 定位器策略

按优先级选择稳定的定位器：

| 优先级 | 定位器 | 稳定性 | 示例 |
|--------|--------|--------|------|
| 1 | `page.locator('#elementId')` | **最稳定** | `page.locator('#loginBtn')` |
| 2 | `page.getByRole('button', { name: '...' })` | 稳定 | `page.getByRole('button', { name: 'Submit' })` |
| 3 | `page.locator('[data-testid="..."]')` | 稳定（需项目配合） | `page.locator('[data-testid="user-table"]')` |
| 4 | `page.locator('.tp-class-name')` | 较弱 | `page.locator('.tp-page-content')` |

## 共享认证辅助函数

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

## 禁止实践

- **不要将 Playwright 用于可以用 `curl` 完成的测试。** 如果只检查 HTTP 状态码、响应头或静态 HTML，应属于 `page_tests/`。
- **不要默认运行 Playwright 测试。** 需要 `--browser` 标志或 Profile 激活。
- **不要在宿主机上安装 Playwright。** 始终在 Docker 容器内运行。
- **不要使用 `page.waitForTimeout()` 进行同步。** 改用 `page.waitForSelector()`、`page.waitForResponse()` 或 Playwright 的自动等待断言。
- **保持测试专注于 JS 重度工作流。** 每个测试应验证在不执行 JavaScript 的情况下无法验证的行为。
