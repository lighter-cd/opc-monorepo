# 页面集成测试模式参考

## 何时使用页面测试（对比 API 测试）

API 测试验证后端契约（路由、状态码、JSON 响应体）。页面测试验证服务端渲染应用的**用户可见体验**：

- `/admin/dashboard` 是否返回 HTML（而不是 JSON 404）？
- HTML 是否包含预期的表格、按钮和卡片？
- 用户能否登录并导航到受保护的页面？
- 页面触发的 API 调用（XHR）是否正确处理认证？

如果你的项目是纯 API（SPA 前端在其他地方），你可能只需要 API 测试。如果你的项目在服务端渲染 HTML（ThinkPHP 视图、Blade 模板、Twig 等）或使用混合模式（服务端渲染外壳 + AJAX），页面测试填补了这一差距。

## 共享 `helpers.sh` 模式

所有页面测试脚本引用 `page_tests/helpers.sh`，它建立在与 `API_tests/helpers.sh` 相同的约定之上，但增加了页面相关的能力：

```bash
source "$(dirname "$0")/helpers.sh"
```

### 核心函数

| 函数 | 用途 |
|------|------|
| `do_curl` | 底层 curl 封装，设置 `HTTP_STATUS` 和 `RESPONSE_BODY` |
| `do_page_curl` | 类似 `do_curl` 但若调用了 `login_as` 则自动发送 `X-Token` 头 |
| `login_as <user> <pass>` | 通过登录 API 认证，保存 token |
| `assert_status` | 检查 `HTTP_STATUS` 是否与预期值匹配 |
| `assert_content_type_html` | 检查响应头中是否包含 `text/html` |
| `assert_html_contains` | 检查 `RESPONSE_BODY` 是否包含子串 |
| `assert_html_not_contains` | 检查 `RESPONSE_BODY` 不包含子串 |
| `assert_html_element` | 检查 HTML 属性/片段（如 `id="myTable"`） |
| `assert_all_links` | 从 HTML 中提取所有内部链接，验证每个返回 HTTP 200 和 text/html |
| `assert_json_field` | 用于页面工作流中的 API 调用 |
| `extract_csrf_from_html` | 从 `<meta>` 或 `<input>` 标签中提取 CSRF token |
| `print_summary` | 输出总计并以正确状态码退出 |

## `run_tests.sh` 中的自动发现

测试执行器使用与 API 测试相同的 `find` 模式自动发现 `page_tests/` 中的 `*_test.sh` 文件。`helpers.sh` 通过基本名排除。添加新测试只需创建新的 `*_test.sh` 文件并设为可执行。

## 编写新的页面测试脚本

1. 创建 `page_tests/<feature>_test.sh`。
2. 顶部引入 `helpers.sh`。
3. 定义 `BASE_URL`（默认：`http://localhost:${NGINX_PORT:-8080}`）。
4. 如果测试认证页面则调用 `login_as`。
5. 使用 `do_page_curl GET "${BASE_URL}/some/page"` 获取页面。
6. 使用 `assert_status`、`assert_content_type_html` 和 `assert_html_contains` 验证。
7. 对于工作流测试，链式请求：获取页面 → 提取数据 → 提交表单 → 验证结果。
8. 以 `print_summary` 结尾。
9. 设为可执行：`chmod +x page_tests/<feature>_test.sh`。

## 强制性链接验证

**每个页面测试必须在每个加载 HTML 页面的 `do_page_curl GET` 后调用 `assert_all_links "$RESPONSE_BODY"`。** 这是一个硬性约束。

仅检查侧边栏链接是不够的 —— 断裂链接可能出现在页面的任何位置：页面内按钮、页脚链接、卡片操作、上下文菜单、面包屑等。`assert_all_links` 函数从 HTML 响应中提取所有内部 `href` 值，去重，并验证每个链接。

```bash
# After loading any page, validate all its internal links:
do_page_curl GET "${BASE_URL}/admin/dashboard"
assert_status "200" "Dashboard returns HTTP 200"
assert_content_type_html "Dashboard Content-Type is text/html"
assert_all_links "$RESPONSE_BODY"
```

该函数：
1. 从 HTML 中提取所有 `href="..."` 值。
2. 过滤为内部应用路径（以 `/` 开头，排除 `/static/`、`#`、`javascript:` URI）。
3. 对 URL 列表去重。
4. 对每个链接执行认证请求，验证 HTTP 200、`text/html` 内容类型和有意义的页面内容。
5. 报告断裂链接的 URL、实际状态码和响应详情。
6. 保存并恢复 `HTTP_STATUS` 和 `RESPONSE_BODY`，不影响调用方的后续断言。

## 示例：测试表单工作流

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

## 预期输出格式

与 API 测试相同 —— 每个断言输出 `[PASS]` 或 `[FAIL]`，每个脚本以摘要结束：

```
  [PASS] Dashboard returns HTTP 200 (HTTP 200)
  [PASS] Dashboard Content-Type is text/html
  [PASS] Dashboard has page content wrapper
  [FAIL] Analytics page has headcount card — HTML element 'id="cardHeadcount"' not found

============================================
 Results: 3 passed, 1 failed out of 4 assertions
============================================
```

执行器将套件级结果汇总为跨越所有阶段的最终摘要。
