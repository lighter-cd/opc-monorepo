---
name: backend-pagetest
description: "语言无关的页面集成测试规范，适用于服务端渲染的 HTML 应用，使用 Bash 和 curl。包含页面测试目录结构、认证页面导航、CSRF Token 提取、强制性全链接验证（assert_all_links）以及表单工作流测试。"
---

# 页面集成测试（backend-pagetest）

## 概述

页面集成测试从用户角度验证**服务端渲染的 HTML 页面**是否正确工作。脚本使用 **Bash + curl** 编写，在**宿主机 Shell** 中运行，完全**语言无关** —— 适用于任何服务端渲染 HTML 的框架（ThinkPHP、Laravel、Django、Rails、ASP.NET 等）。

### 适用场景

- 验证页面返回 HTTP 200 且 `Content-Type: text/html`。
- 检查 HTML 包含预期的元素：页面标题、表单、表格、按钮、导航。
- 验证**每个页面上的每个内部链接都可访问**（强制性）。
- 测试用户工作流：登录 → 导航 → 交互 —— 全部通过模拟 HTTP 请求完成。

### 不适用场景

- **纯 API 后端** —— 用 `backend-apitest`。
- **PHP 单元逻辑** —— 用 `lnmp-unittest`。
- **JavaScript 重度 UI** —— 用 `playwright-e2e`。

### 适用性判断

- **需要页面测试：** 项目包含视图/模板目录（`views/`、`templates/`）、服务端 HTML 渲染、或模板引擎。
- **不需要页面测试：** 没有服务端模板、SPA 前端、或仅返回 JSON 的 API。

## 操作指令（SOP）

当被要求为服务端渲染应用创建页面集成测试时，请严格遵循以下顺序：

### 第 1 步：创建目录结构与 helper 文件

1. 确定 **backend root**（参见下方注解），确保该目录下已存在 `page_tests/` 目录。如果不存在，立即创建。
2. 创建 `page_tests/helpers.sh` —— 共享的 HTML 断言和认证函数（参见第 2 步）。
3. 为每个页面域创建一个测试脚本 `page_tests/*_test.sh`（参见第 4 步）。
4. 确保 `run_tests.sh` 存在（可选，参见 `examples/run_tests.sh.template`）。

> **Backend root 与仓库根目录的区别。** 所有路径均相对于 **backend root** ——
> 即存放 `docker-compose.yml`（以及 PHP 项目的 `composer.json`）的目录。
> 在单栈项目中，backend root 就是仓库根目录。在 **full-stack monorepo** 中，
> 如果后端代码独立在 `backend/` 目录中（与 `frontend/`、`mobile/` 等并列），
> 则 backend root 为 `backend/`；`page_tests/` 和 `run_tests.sh` 应放在该目录下
>（例如 `backend/page_tests/`、`backend/run_tests.sh`），与被测试的服务端渲染应用
> 毗邻 —— 而非放在仓库根目录。

项目结构（路径相对于 backend root）：

```
<backend-root/>             # 单栈项目为仓库根目录；monorepo 中为 backend/
  docker-compose.yml
  page_tests/
    helpers.sh                # 共享函数（login, HTML assertions, link validation）
    dashboard_test.sh         # 每个页面域一个脚本
    employees_test.sh
    ...
  run_tests.sh                # 测试执行器（可选）
```

> **注意：** `run_tests.sh` 可将本技能与 `backend-apitest`、`lnmp-unittest` 组合。

### 第 2 步：生成 helpers.sh

1. 先 Read `examples/helpers.sh.template`，再生成 `page_tests/helpers.sh`。
2. helpers.sh 在基础断言库之上增加页面特定函数：
   - `do_page_curl` —— 自动发送 auth token 的 curl 封装。
   - `login_as <user> <pass>` —— 通过登录 API 认证，保存 token。
   - `assert_html_contains` / `assert_html_not_contains` —— HTML 内容断言。
   - `assert_content_type_html` —— 检查 Content-Type 是否为 `text/html`。
   - `assert_all_links <html> [current_path]` —— **强制性**全链接验证。
   - `extract_csrf_from_html [field_name]` —— CSRF token 提取。

参考：`examples/helpers.sh.template`

### 第 3 步：配置认证与运行环境

1. 确定测试用户凭据和登录 API 端点（默认 `POST ${BASE_URL}/api/auth/login`）。
2. 配置 `PAGE_ROUTE_PREFIXES` —— 设置项目内部路由前缀（默认 `/admin/ /hr/ /analyst/ /manager/ /login`）。
3. 配置 `MAX_LINKS_TO_CHECK` —— 每次链接验证上限（默认 50）。
4. 确认 `run_tests.sh` 的 Docker 自动启动逻辑正确（如适用）。**Target 约束：** `compose up -d` 必须只启动 **app stack**（nginx/php/mysql）；临时性的 `test` service 通过 `profiles: [test]` 保持排除，页面阶段绝不能启动单元测试容器。仅在页面测试实际执行时才启动 app stack。

参考：`references/link-validation-details.md`

### 第 4 步：编写测试脚本

遵循以下约定编写测试脚本：

1. **顶部引入 helpers.sh** —— `source "$(dirname "$0")/helpers.sh"`。
2. **定义 BASE_URL** —— 默认 `http://localhost:${NGINX_PORT:-8080}`。
3. **对认证页面调用 `login_as`**。
4. **使用 `do_page_curl` 发送所有页面请求**（自动发送 auth token）。
5. **每次页面加载后调用 `assert_all_links "$RESPONSE_BODY"`** —— 硬性约束。
6. **以 `print_summary` 结尾**。
7. **设为可执行** —— `chmod +x page_tests/<feature>_test.sh`。

**测试脚本示意：**

```bash
source "$(dirname "$0")/helpers.sh"
BASE_URL="${BASE_URL:-http://localhost:${NGINX_PORT:-8080}}"

# 登录
login_as "admin" "Admin@12345"

# 加载页面 + 验证链接
do_page_curl GET "${BASE_URL}/admin/dashboard"
assert_status "200" "Dashboard loads"
assert_all_links "$RESPONSE_BODY" "/admin/dashboard"

print_summary
```

参考：`examples/dashboard_test.sh.template` | `references/link-validation-details.md`

### 第 5 步：验证执行

```bash
# 运行所有页面测试
./run_tests.sh --page

# 指定单个测试脚本
./run_tests.sh --page dashboard_test.sh

# 直接运行（需要后端已启动）
./page_tests/dashboard_test.sh
```

参考：`examples/run_tests.sh.template`

## 核心规则（快速参考）

- **`assert_all_links` 是硬性约束** —— 每加载一个页面必须调用一次。否则视为测试遗漏。
- **`login_as` + `do_page_curl`** —— 认证自动处理，无需手动管理 token。
- **`BASE_URL`** —— 默认端口 8080，通过 `NGINX_PORT` 环境变量覆盖。
- **仅限 Docker app stack** —— 页面阶段仅启动 **app stack**（`compose up -d`：nginx/php/mysql）；`test` service 必须通过 `profiles: [test]` 保持排除。仅在页面测试执行时才启动 app stack。
- **`PAGE_ROUTE_PREFIXES`** —— 控制哪些路径被视为"内部页面"进行链接验证。
- **CSRF 提取** —— 使用 `extract_csrf_from_html` 处理表单提交工作流。

## 注意事项（关键陷阱）

- **遗漏 `assert_all_links`：** 这是最常见的测试遗漏。每个 `do_page_curl GET` 后必须跟一个链接验证。
- **会话被 `/logout` 意外终止：** helpers.sh 已自动排除 `/logout` 路径。
- **链接超时：** 页面链接过多时设置 `MAX_LINKS_TO_CHECK`。
- **认证失败：** 检查 `login_as` 使用的凭据和 API 端点是否匹配项目配置。
- **误报非 HTML：** 如果链接指向 API 端点而非页面，调整 `PAGE_ROUTE_PREFIXES`。
- **CSRF token 提取失败：** 检查 `extract_csrf_from_html` 参数是否匹配 `<input name="...">` 的字段名。

## 相关技能

- **`backend-apitest`** —— API 功能测试，共享同一个后端和 Docker 自动启动逻辑。页面测试通常也验证所依赖的 API 端点。
- **`lnmp-unittest`** —— PHP 单元测试。
- **`playwright-e2e`** —— 端到端浏览器测试，覆盖 curl 无法测试的 JS 重度工作流。
