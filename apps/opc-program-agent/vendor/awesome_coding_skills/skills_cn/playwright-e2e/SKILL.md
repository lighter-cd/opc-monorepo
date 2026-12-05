---
name: playwright-e2e
description: "基于 Playwright 的端到端浏览器测试，适用于 Web 应用。涵盖基于 Docker 的 Playwright 环境、测试脚本约定，以及与现有 LNMP 测试管线的集成。当用户提到 Playwright、E2E、浏览器自动化、DOM 验证、真实浏览器测试或渲染 UI 验证时触发。"
---

# 端到端浏览器测试（Playwright）

## 概述

Playwright 提供真正的浏览器自动化，验证 curl 页面测试无法覆盖的 JavaScript 行为、DOM 状态和用户流程。`page_tests/` 验证服务端渲染的 HTML 结构和 API 契约，而 Playwright 测试在真实浏览器引擎中执行 JavaScript —— 从用户角度验证动态渲染、事件处理、AJAX 工作流和 DOM 变更是否行为正确。

### 适用场景

- 依赖 JavaScript 执行的关键用户旅程（登录 → 仪表盘 → 复杂表单提交 → 动态结果渲染）。
- DOM 状态在 AJAX 调用后发生变化的工作流。
- 与富 UI 组件的交互（日期选择器、拖放、模态框、动态表格）。
- 验证前端 JavaScript 是否正确消费 API 响应并渲染到 DOM。

### 不适用场景

- 简单的页面加载检查（HTTP 状态码、Content-Type、静态 HTML） —— 使用 `backend-pagetest`。
- API 契约测试 —— 使用 `backend-apitest`。
- 任何可以用 `curl` + HTML 解析验证的内容 —— Playwright 更慢、更重。

## 操作指令（SOP）

当被要求为 Web 应用创建 Playwright 浏览器测试时，请严格遵循以下顺序：

### 第 1 步：创建目录结构与基础文件

1. 确定 **backend root**（参见下方注解），确保该目录下已存在 `browser-tests/` 目录。如果不存在，立即创建。
2. 创建 `browser-tests/package.json`（添加 `@playwright/test` 依赖）。
3. 创建 `browser-tests/playwright.config.js` —— Playwright 配置（参见第 2 步）。
4. 创建 Docker 环境文件：`docker/browser-test/Dockerfile.playwright`、`docker-compose.yml` 中的 `browser-test` service（参考模板）。
5. 创建 `browser-tests/*.spec.js` 测试文件。

> **Backend root 与仓库根目录的区别。** 虽然这些测试驱动的是**前端** UI，但测试框架锚定在
> **backend root** —— 即存放 `docker-compose.yml`（定义了 `browser-test` service）
> 和 `run_tests.sh` 的目录。在单栈项目中，backend root 就是仓库根目录。在
> **full-stack monorepo** 中，如果后端代码独立在 `backend/` 目录中（与 `frontend/`、
> `mobile/` 等并列），则 backend root 为 `backend/`；`browser-tests/`、
> `docker/browser-test/` 相关文件和 `run_tests.sh` 均应放在该目录下，与定义
> `browser-test` service 的 `docker-compose.yml` 毗邻 —— 而非放在仓库根目录。
> `baseURL` 仍指向被测试的已部署应用，无论其在何处运行。

项目结构（路径相对于 backend root）：

```
<backend-root/>           # 单栈项目为仓库根目录；monorepo 中为 backend/
  docker-compose.yml      # 定义 `browser-test` service
  browser-tests/
    package.json            # Playwright 依赖
    playwright.config.js    # Playwright 配置
    *.spec.js               # 测试文件
    helpers/
      auth.js               # 共享认证辅助函数（可选）
  run_tests.sh            # 测试执行器（可选）
```

测试在专用的 `browser-test` Docker service 中运行，仅通过 `--browser` 标志激活。

参考：`examples/Dockerfile.playwright.template` | `examples/docker-compose.browser-test-snippet.yml`

### 第 2 步：生成 Playwright 配置

1. 先 Read `examples/playwright.config.js.template`，再生成 `browser-tests/playwright.config.js`。
2. `baseURL` 从 `process.env.BASE_URL` 读取（默认 `http://localhost:8080`）。
3. 仅使用 Chromium（集成测试中不需要跨浏览器）。
4. 设置超时：操作 30s，测试 60s。
5. 在 CI 中禁用重试（不稳定的测试应修复，而非重试）。
6. HTML 报告输出到 `browser-tests/test-results/`。

参考：`examples/playwright.config.js.template`

### 第 3 步：配置 Docker 测试环境

1. 确认 `docker-compose.yml` 中存在 `browser-test` service 定义：
   - 使用 `profiles: [browser-test]`，确保默认不启动。
   - 镜像从 `docker/browser-test/Dockerfile.playwright` 自构建（基于 `debian:bookworm-slim`）。
   - 构建参数：`APT_MIRROR`（可选）、`PLAYWRIGHT_CHROMIUM_CHANNEL`（默认 `stable`）。
   - 挂载 `./browser-tests` 到容器内 `/app/browser-tests`。
   - 网络加入项目 Docker 网络，`BASE_URL` 指向内部服务名（如 `http://nginx`）。
2. 根据网络环境决定 Chromium 安装模式：
   - **有网络** —— 让 Dockerfile 在线下载。
   - **无网络** —— 准备离线 zip 包到 `docker/browser-test/chromium-cache/`。
3. 预构建镜像：`docker compose build browser-test`。

参考：`examples/Dockerfile.playwright.template` | `references/playwright-details.md`

### 第 4 步：编写测试脚本

遵循以下模式编写测试：

1. **导入 Playwright** —— 使用 `@playwright/test`。
2. **导航** —— `page.goto(process.env.BASE_URL + '/path')`。
3. **认证** —— 通过 UI 登录或使用共享认证辅助函数。
4. **交互** —— 使用 Playwright 定位器（ID > Role > data-testid > CSS class）。
5. **断言** —— `expect(page.locator(...)).toBeVisible()` 等。
6. **清理** —— 删除测试数据（API 调用或 UI）。

**测试脚本示意：**

```javascript
const { test, expect } = require('@playwright/test');
const { login } = require('./helpers/auth');

test('user can complete simulation workflow', async ({ page }) => {
    await login(page, 'admin', 'Admin@12345');
    await page.goto(process.env.BASE_URL + '/scenarios');
    await page.locator('#runSimulationBtn').click();
    await expect(page.locator('#resultSection')).toBeVisible();
});
```

参考：`examples/browser-tests/login.spec.js` | `references/playwright-details.md`

### 第 5 步：验证执行

```bash
# 预构建镜像（一次性）
docker compose build browser-test

# 运行所有浏览器测试
./run_tests.sh --browser

# 指定单个测试文件
docker compose --profile browser-test run --rm browser-test \
    npx playwright test scenarios.spec.js
```

## 核心规则（快速参考）

- **仅限 JS 重度工作流** —— 能用 `curl` 测的不要用 Playwright。
- **Docker 容器内运行** —— 不要在宿主机安装 Playwright。
- **`--browser` 标志激活** —— 默认不运行，需显式指定。
- **仅限 Docker app stack** —— app stack（`compose up -d`：nginx/php/mysql）启动被测试的已部署应用，而浏览器测试套件通过 `compose --profile browser-test run --rm browser-test` 一次性运行。`test` 和 `browser-test` 两种 service 均通过 profile 隔离，`up -d` 不启动其中任何一个 —— 每个阶段仅启动自己的目标。
- **Chromium only** —— 集成测试无需跨浏览器。
- **禁止 `page.waitForTimeout()`** —— 改用 `waitForSelector` / `waitForResponse` / auto-waiting。
- **自包含镜像** —— 构建后无需外部仓库访问。

## 注意事项（关键陷阱）

- **构建不加 `--browser` 标志：** 浏览器测试默认不运行，CI 脚本中需要显式添加。
- **离线环境缺少 zip 包：** 构建过程会尝试从网络下载 Chromium，如果网络不可用则失败。预先准备离线缓存。
- **定位器脆弱：** 优先使用 ID 和 Role 而非 CSS class，class 变更频繁。
- **超时设置不当：** 如果页面加载慢，增大 `playwright.config.js` 中的 `timeout`。
- **宿主机安装 Playwright：** 不要在宿主机 `npm install` Playwright，始终通过 Docker 运行。

## 相关技能

- **`backend-apitest`** —— API 契约测试，Playwright 验证的 UI 通常依赖这些 API。
- **`backend-pagetest`** —— curl 页面测试，覆盖 Playwright 不需要的静态 HTML 验证。
- **`lnmp-unittest`** —— PHP 单元测试。
- **`lnmp-docker`** —— 定义 Docker 环境和 `browser-test` service 所依赖的网络。
