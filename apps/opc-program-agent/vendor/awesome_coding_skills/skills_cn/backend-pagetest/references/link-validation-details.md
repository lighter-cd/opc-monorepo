# 强制性链接验证详解

## `assert_all_links` 工作原理

1. 接收 HTML 响应体和可选的当前路径（用于跳过自引用）。
2. 使用可移植的 `grep -oE` 提取所有 `href="..."` 值。
3. 仅过滤为内部应用路径 —— 通过 `PAGE_ROUTE_PREFIXES` 配置（默认：`/admin/`, `/hr/`, `/analyst/`, `/manager/`, `/login`）。
4. 排除静态资源（`/static/`、`/assets/`、`/uploads/`）、片段锚点（`#`）、`javascript:` URI、`/logout`（会导致会话失效）和外部 URL。
5. 对 URL 列表去重。
6. 对每个 URL 执行认证请求并验证：
   - HTTP 状态码为 `200`。
   - `Content-Type` 头包含 `text/html`。
   - 响应体包含有意义的页面内容（`tp-page-content`、`<html` 或 `<body`）。
7. 尊重 `MAX_LINKS_TO_CHECK`（默认：50）以防止在链接密集型页面上超时。
8. 报告每个断裂链接的 URL、实际状态码和响应详情。
9. 保存并恢复 `HTTP_STATUS`/`RESPONSE_BODY`，避免影响调用方的后续断言。

## 配置变量

`helpers.sh` 暴露两个配置变量（在引入前设置）：

```bash
# Limit link checks to prevent timeout (default: 50)
MAX_LINKS_TO_CHECK="${MAX_LINKS_TO_CHECK:-50}"

# Route prefixes treated as internal application pages
# Adjust to match your project's URL structure
PAGE_ROUTE_PREFIXES="${PAGE_ROUTE_PREFIXES:-/admin/ /hr/ /analyst/ /manager/ /login}"
```

## 常见问题

| 问题 | 原因 | 解决 |
|------|------|------|
| 大量断裂链接 | 应用重构路由变更 | 运行 `assert_all_links` 并修复报告的路由 |
| 超时 | 页面链接过多 | 设置 `MAX_LINKS_TO_CHECK` 或缩小 `PAGE_ROUTE_PREFIXES` |
| 误报 404 | `/logout` 链接被检查后会话失效 | helpers.sh 已自动排除 `/logout` |
| 误报非 HTML | 链接指向 API 端点而非页面 | 调整 `PAGE_ROUTE_PREFIXES` 排除 API 路径 |

## CSRF Token 提取

对于表单工作流测试，从 HTML 中提取 CSRF token：

```bash
do_page_curl GET "${BASE_URL}/admin/employees"
extract_csrf_from_html "_token"
# CSRF_TOKEN is now set

do_page_curl POST "${BASE_URL}/api/employees" \
    -H "Content-Type: application/json" \
    -d "{\"_token\":\"${CSRF_TOKEN}\",\"name\":\"Test User\"}"
assert_status "200" "Employee created"
```

辅助函数按顺序搜索：
1. `<meta name="csrf-token" content="...">`
2. `<input type="hidden" name="<field_name>" value="...">`
