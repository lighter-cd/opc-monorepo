# 测试脚本参考

## 快速示例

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

## 断言函数详解

| 函数 | 参数 | 说明 |
|------|------|------|
| `do_curl` | `<method> <url> [curl args...]` | 执行 curl 请求，设置 `HTTP_STATUS` 和 `RESPONSE_BODY`。自动管理 cookie jar。 |
| `log_pass` | `<label>` | 输出 `[PASS]` 并递增计数器 |
| `log_fail` | `<label>` | 输出 `[FAIL]` 并递增计数器 |
| `log_info` | `<label>` | 输出 `[INFO]` 信息 |
| `assert_status` | `<expected> <label>` | 断言 `HTTP_STATUS` 等于预期值 |
| `assert_body_contains` | `<substring> <label>` | 断言响应体包含指定文本 |
| `assert_body_not_contains` | `<substring> <label>` | 断言响应体不包含指定文本 |
| `assert_json_field` | `<field> <expected> <label>` | 断言 JSON 响应包含预期字段值 |
| `assert_cookie_exists` | `<name> <label>` | 断言 cookie jar 中存在指定 cookie |
| `print_summary` | — | 输出总计，退出 0（全部通过）/ 1（有失败） |

## 完整 API 测试脚本

参考：`examples/api-test-template.sh`

## 运行方式

```bash
# 运行所有 API 测试
./run_tests.sh --api

# 运行指定测试脚本
./run_tests.sh --api auth_test.sh

# 直接运行单个脚本（需先启动后端）
chmod +x API_tests/auth_test.sh
./API_tests/auth_test.sh
```

## Docker 自动启动

测试执行器在运行前检查应用是否可访问：

1. 通过 `curl http://localhost:${NGINX_PORT:-8080}/login` 检查。
2. **如果不可访问：**
   - 如果 `docker-compose.yml` 存在 → `docker compose up -d` 自动启动。
   - 如果没有 `docker-compose.yml` → **报错退出**（测试需要运行中的后端）。
3. 如果可访问 → 立即运行测试。

## 阶段后清理

API 测试完成后，执行器清理以防止级联失败：

```bash
# 重置限频和登录锁定
docker compose exec -T php rm -f /var/www/html/runtime/cache/rate_*.json 2>/dev/null || true
docker compose exec -T mysql mysql -uroot -p"${MYSQL_ROOT_PASSWORD}" "${MYSQL_DATABASE}" \
    -e "DELETE FROM tp_login_attempts;" 2>/dev/null || true
```

> **注意：** 清理命令是 PHP/LNMP 特定的。对于非 PHP 项目，请省略或替换为项目合适的清理方式。

## 测试自动发现

测试执行器使用 `find` 自动发现测试脚本：

```bash
find "API_tests" -maxdepth 1 -name '*_test.sh' -print0
```

`helpers.sh` 通过文件名排除。添加新测试只需创建 `*_test.sh` 文件并设为可执行。

## 环境变量

| 变量 | 默认值 | 用途 |
|------|--------|------|
| `NGINX_PORT` | `8080` | HTTP 后端宿主机端口 |
| `BASE_URL` | `http://localhost:${NGINX_PORT:-8080}` | 基础 URL，每个脚本可单独覆盖 |
| `PROJECT_NAME` | `$(basename "$(pwd)")` | Docker Compose 项目名称 |
