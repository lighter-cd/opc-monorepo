---
name: backend-apitest
description: "语言无关的 API 功能测试规范，使用 Bash 和 curl。包含 API 测试目录结构、共享辅助断言（HTTP 状态码、JSON 字段、响应体）、测试自动发现、curl 执行方式，以及与任意 HTTP 后端的集成。"
structureRules:
  test_api: API_tests
fileRolePrompts:
  API_tests/helpers.sh: 这是共享断言函数（do_curl, assert_status, assert_json_field, assert_body_contains, print_summary 等），所有测试脚本 source 此文件。
  API_tests/*: 这是 API 功能测试脚本，按功能域拆分，source helpers.sh，以 print_summary 结尾，chmod +x 可执行。
ingestPriority: [test_api]
---

# API 功能测试（backend-apitest）

## 概述

API 功能测试针对实际的 HTTP 后端验证 REST 端点返回正确的**状态码、JSON 体和响应头**。脚本使用 **Bash + curl** 编写，在**宿主机 Shell** 中运行，完全**语言无关** —— 适用于 PHP、Node.js、Python、Go 或任意 HTTP 服务。

### 适用场景

- 后端契约：路由存在性、认证、授权、CRUD 操作、错误码。
- 验证 API 端点返回预期的状态码和响应结构。
- 后端变更后的回归测试。
- CI/CD 管道验证。

### 不适用场景

- PHP 单元逻辑 —— 改用 `lnmp-unittest`。
- HTML 页面渲染 —— 改用 `backend-pagetest`。
- JavaScript 重度 UI 流程 —— 改用 `playwright-e2e`。

## 操作指令（SOP）

当被要求为 HTTP 后端创建 API 功能测试时，请严格遵循以下顺序：

### 第 1 步：创建目录结构与 helper 文件

1. 确定 **backend root**（参见下方注解），确保该目录下已存在 `API_tests/` 目录。如果不存在，立即创建。
2. 创建 `API_tests/helpers.sh` —— 共享的日志、断言和 HTTP 工具函数（参见第 2 步）。
3. 为每个功能域创建一个测试脚本 `API_tests/*_test.sh`（参见第 4 步）。
4. 确保 `run_tests.sh` 存在（可选，参见 `examples/run_tests.sh.template`）。

> **Backend root 与仓库根目录的区别。** 本技能中所有路径均相对于 **backend root** ——
> 即存放 `docker-compose.yml`（以及 PHP 项目的 `composer.json`）的目录。
> 在单栈项目中，backend root 就是仓库根目录。在 **full-stack monorepo** 中，
> 如果后端代码独立在 `backend/` 目录中（与 `frontend/`、`mobile/` 等并列），
> 则 backend root 为 `backend/`；`API_tests/` 和 `run_tests.sh` 应放在该目录下
>（例如 `backend/API_tests/`、`backend/run_tests.sh`），与 runner 自动启动的
> `docker-compose.yml` 毗邻 —— 而非放在仓库根目录。

项目结构（路径相对于 backend root）：

```
<backend-root>/            # 单栈项目为仓库根目录；monorepo 中为 backend/
  docker-compose.yml
  API_tests/
    helpers.sh            # 共享函数（logging, assertions, HTTP）
    auth_test.sh          # 每个功能域一个脚本
    campaign_test.sh
    ...
  run_tests.sh             # 测试执行器（可选）
```

> **注意：** `run_tests.sh` 可将本技能与 `backend-pagetest`、`lnmp-unittest` 或 `playwright-e2e` 组合。

### 第 2 步：生成 helpers.sh

1. 先 Read `examples/helpers.sh.template`，再生成 `API_tests/helpers.sh`。
2. helpers.sh 提供以下核心函数：`do_curl`、`log_pass`/`log_fail`/`log_info`、`assert_status`、`assert_body_contains`、`assert_body_not_contains`、`assert_json_field`、`assert_cookie_exists`、`print_summary`。
3. Cookie jar 和 cleanup trap 已自动处理 —— 测试脚本无需额外管理临时文件。

参考：`examples/helpers.sh.template` | `references/test-script-reference.md`

### 第 3 步：配置测试运行环境

1. 确认测试环境变量的正确取值：
   - `NGINX_PORT` —— HTTP 后端宿主机端口（默认 8080）。
   - `BASE_URL` —— 基础 URL，每个脚本可单独覆盖。
   - `PROJECT_NAME` —— Docker Compose 项目名称。
2. 确认 `run_tests.sh` 能自动发现测试脚本（通过 `find API_tests -name '*_test.sh'`）。
3. 确认 `run_tests.sh` 的 Docker 自动启动逻辑正确：
   - 如果应用不可访问且 `docker-compose.yml` 存在 → 自动 `docker compose up -d`。
   - 如果不可访问且没有 `docker-compose.yml` → 报错退出。
   - **Target 约束：** `up -d` 必须只启动 **app stack**（nginx/php/mysql）。临时性的 `test` service
     已通过 `profiles: [test]` 排除；API 阶段绝不能启动单元测试容器。仅在 API 测试实际执行时才启动 app stack。

参考：`references/test-script-reference.md`

### 第 4 步：编写测试脚本

遵循以下约定编写测试脚本：

1. **每个脚本聚焦一个功能域** —— 如 `auth_test.sh`、`campaign_test.sh`。
2. **顶部引入 helpers.sh** —— `source "$(dirname "$0")/helpers.sh"`。
3. **定义 BASE_URL** —— 默认 `http://localhost:${NGINX_PORT:-8080}`。
4. **使用 `do_curl` 发起所有 HTTP 请求**，使用断言函数验证结果。
5. **以 `print_summary` 结尾**。
6. **设为可执行** —— `chmod +x API_tests/<feature>_test.sh`。

**测试脚本示意：**

```bash
source "$(dirname "$0")/helpers.sh"
BASE_URL="${BASE_URL:-http://localhost:${NGINX_PORT:-8080}}"

do_curl GET "${BASE_URL}/api/users"
assert_status "200" "GET users returns 200"
assert_json_field "code" "0" "API returns code 0"

print_summary
```

参考：`examples/api-test-template.sh` | `references/test-script-reference.md`

### 第 5 步：验证执行

```bash
# 运行所有 API 测试
./run_tests.sh --api

# 指定单个测试脚本
./run_tests.sh --api auth_test.sh

# 直接运行（需要后端已启动）
./API_tests/auth_test.sh
```

参考：`references/test-script-reference.md`

## 核心规则（快速参考）

- **语言无关** —— 适用于任意 HTTP 后端（PHP/Node/Python/Go）。
- **共享 helpers.sh** —— 所有脚本引用同一个 helper，避免代码重复。
- **自动发现** —— 脚本由 `find` 自动发现，无需硬编码列表。
- **`print_summary`** —— 每个脚本必须以 `print_summary` 结尾。
- **可执行权限** —— 每个 `*_test.sh` 文件必须 `chmod +x`。
- **Docker 自动启动（仅 app stack）** —— 如果 `docker-compose.yml` 存在且应用未运行，
  执行 `compose up -d` 启动 app stack（nginx/php/mysql）。**禁止**启动 `test` 容器 ——
  它应通过 `profiles: [test]` 保持隔离。仅在 API 测试实际执行时才启动 app stack。

## 注意事项（关键陷阱）

- **后端未运行：** 如果应用未启动且没有 `docker-compose.yml`，测试会报错退出。
- **端口错误：** 检查 `NGINX_PORT` 环境变量（默认 8080）。404 通常意味着端口不对。
- **helpers.sh 未引入：** 每个脚本顶部必须有 `source "$(dirname "$0")/helpers.sh"`。
- **脚本不可执行：** 忘记 `chmod +x` 会导致 runner 跳过该脚本。
- **`test` service 未加 profile：** 如果 `test` service 缺少 `profiles: [test]`，
  `docker compose up -d` 执行 API 阶段时也会启动它 —— 导致 PHPUnit 意外在 API 运行期间执行
  （或退出）。单元测试容器必须加 profile 隔离，使 `up -d` 只启动 app stack。
- **阶段后清理缺失：** 对于 LNMP 项目，限频和登录锁可能导致后续阶段级联失败。

## 相关技能

- **`backend-pagetest`** —— 页面集成测试，共享同一个运行中的后端和 Docker 自动启动逻辑。
- **`lnmp-unittest`** —— PHP 单元测试。
- **`playwright-e2e`** —— 端到端浏览器测试。
- **`lnmp-docker`** —— 定义 LNMP Docker 环境（当与 PHP 项目配合时）。
