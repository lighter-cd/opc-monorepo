# API 测试模式参考

## 共享 `helpers.sh` 模式

所有 API 测试脚本引用位于 `API_tests/helpers.sh` 的同一个 `helpers.sh` 文件。这避免了在每个测试脚本中重复日志、断言和 HTTP 工具代码，并确保一致的输出格式。

每个测试脚本以以下内容开头：

```bash
source "$(dirname "$0")/helpers.sh"
```

这提供了：颜色常量、带自动计数器的 `log_pass()`/`log_fail()`/`log_info()`、用于 HTTP 请求的 `do_curl()`（设置 `HTTP_STATUS` 和 `RESPONSE_BODY`）、断言函数（`assert_status`、`assert_body_contains`、`assert_body_not_contains`、`assert_json_field`、`assert_cookie_exists`），以及输出总计并以正确状态码退出的 `print_summary()` 函数。

## `run_tests.sh` 中的自动发现

测试执行器**不**维护硬编码的测试脚本列表。相反，它使用 `find` 发现 `API_tests/` 中的所有 `*_test.sh` 文件：

```bash
find "$API_TEST_DIR" -maxdepth 1 -name '*_test.sh' -print0
```

`helpers.sh` 通过检查基本名排除。这意味着添加新测试只需在 `API_tests/` 中创建新的 `*_test.sh` 文件并设为可执行 —— 无需修改执行器。

## 编写新的 API 测试脚本

1. 复制 `examples/api-test-template.sh` 到 `API_tests/<feature>_test.sh`。
2. 替换 `{{name}}`、`{{description}}` 和 `{{PROJECT_NAME}}` 占位符。
3. 顶部引入 `helpers.sh`。
4. 定义 `BASE_URL`（默认：`http://localhost:${NGINX_PORT:-8080}`）。
5. 使用 `do_curl` 和断言函数编写测试用例。
6. 以 `print_summary` 结尾。
7. 设为可执行：`chmod +x API_tests/<feature>_test.sh`。

## 预期输出格式

每个测试输出 `[PASS]` 或 `[FAIL]` 每条断言：

```
  [PASS] Login with valid credentials (HTTP 200)
  [FAIL] Login with wrong password — expected HTTP 401, got HTTP 200
```

每个脚本以摘要结束：

```
============================================
 Results: 5 passed, 1 failed out of 6 assertions
============================================
```

然后执行器将套件级结果（每个脚本的通过/失败）汇总为最终摘要，包含总计/通过/失败计数和总体退出码。
