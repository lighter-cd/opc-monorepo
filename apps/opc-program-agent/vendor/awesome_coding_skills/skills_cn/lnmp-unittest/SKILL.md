---
name: lnmp-unittest
description: "PHP 单元测试规范，基于 PHPUnit 运行在 LNMP Docker 环境中。包含 PHPUnit 配置、测试目录结构、Mock 约定、Bootstrap 初始化，以及与 lnmp-docker 的 test service 集成方式。"
structureRules:
  test_unit: unit_tests
fileRolePrompts:
  unit_tests/phpunit.xml: 这是 PHPUnit 配置，必须含 bootstrap 属性与 <php><env> 块，cache 目录 /tmp/.phpunit.cache。
  unit_tests/bootstrap.php: 这是 PHPUnit bootstrap，必须 require ../vendor/autoload.php，启动框架环境。
  unit_tests/*: 这是单元测试文件，与被测类 1:1 对应，不含 @depends，用 createMock 替代真实依赖。
ingestPriority: [test_unit]
---

# PHP 单元测试（lnmp-unittest）

## 概述

单元测试通过 **mock** 验证独立的 PHP 类和函数 —— 不涉及数据库、I/O 或外部服务。测试运行快速，在 Docker `test` 容器内执行，使用 **PHPUnit** 作为测试框架。

### 适用场景

- 业务逻辑、Service 层、数据转换、校验器。
- 任何可以通过构造函数注入依赖并进行 mock 的 PHP 类。
- 验证边界条件、异常路径和返回值。

### 不适用场景

- 数据库查询、HTTP 请求、文件系统操作 —— 改用 `backend-apitest`。
- 服务端渲染页面验证 —— 改用 `backend-pagetest`。

## 操作指令（SOP）

当被要求为 PHP 项目创建或配置单元测试时，请严格遵循以下顺序：

### 第 1 步：创建目录结构与基础文件

1. 确定 **backend root**（参见下方注解），确保该目录下已存在 `unit_tests/` 目录。如果不存在，立即创建。
2. 创建三个基础文件：
   - `unit_tests/phpunit.xml` —— PHPUnit 配置文件（参见第 2 步）。
   - `unit_tests/bootstrap.php` —— 自动加载与框架初始化（参见第 3 步）。
   - `run_tests.sh` —— 测试执行器（可选，参见 `examples/run_tests.sh.template`）。
3. 确认 `composer.json` 中存在 `"phpunit/phpunit": "^10.5"` 依赖。如果缺失则添加。

> **Backend root 与仓库根目录的区别。** 所有路径均相对于 **backend root** ——
> 即存放 `composer.json` 和 `docker-compose.yml` 的目录。
> 在单栈项目中，backend root 就是仓库根目录。在 **full-stack monorepo** 中，
> 如果后端代码独立在 `backend/` 目录中（与 `frontend/`、`mobile/` 等并列），
> 则 backend root 为 `backend/`；`unit_tests/` 和 `run_tests.sh` 应放在该目录下
>（例如 `backend/unit_tests/`、`backend/run_tests.sh`），与所需的
> `composer.json`/`docker-compose.yml` 毗邻 —— 而非放在仓库根目录。

项目结构（路径相对于 backend root）：

```
<backend-root/>             # 单栈项目为仓库根目录；monorepo 中为 backend/
  composer.json
  docker-compose.yml
  unit_tests/
    phpunit.xml             # PHPUnit 配置文件
    bootstrap.php           # 框架启动 + 自动加载
    AuthServiceTest.php     # 每个源类对应一个测试类
    ...
  run_tests.sh              # 测试执行器（可选）
```

> **注意：** `run_tests.sh` 可将本技能与 `backend-apitest`、`backend-pagetest` 或 `playwright-e2e` 组合。每个技能提供各自的阶段模板。

### 第 2 步：生成 PHPUnit 配置文件

1. 先 Read `examples/phpunit.xml.template`，再生成 `unit_tests/phpunit.xml`。
2. `bootstrap` 属性**必须**指向 `bootstrap.php`。
3. 使用 `<php><env>` 块注入测试专属环境变量（`ENCRYPTION_KEY`、`APP_ENV=testing` 等）。
4. 缓存目录**必须**设为 `/tmp/.phpunit.cache` —— 确保只读卷挂载下可写入。
5. Test suite 递归扫描当前目录下所有 `*Test.php` 文件。

参考：`examples/phpunit.xml.template`

### 第 3 步：创建 Bootstrap 脚本

1. 先 Read `examples/bootstrap.php.template`，再生成 `unit_tests/bootstrap.php`。
2. **必须**引入 Composer 自动加载器：`require __DIR__ . '/../vendor/autoload.php';`。
3. 根据项目框架启动应用环境（ThinkPHP / Laravel / 其他），使 `config()`、`env()` 等辅助函数可用。

参考：`examples/bootstrap.php.template`

### 第 4 步：编写测试类

遵循以下约定编写测试类：

1. **一对一对应** —— `AuthServiceTest.php` 测试 `AuthService.php`。
2. **PSR-4 命名** —— 命名空间与源类一致，方法名描述行为（如 `testLoginWithValidCredentialsReturnsToken`）。
3. **测试独立** —— 禁止 `@depends`，不共享静态/实例状态。
4. **Mock 替代真实依赖** —— 禁止连接真实数据库、HTTP 或文件系统。
5. **Data Provider** —— 多组输入场景优先使用 `@dataProvider`。

**Mock 示意：**

```php
// AuthServiceTest.php（完整文件见模板）
$userRepo = $this->createMock(UserRepositoryInterface::class);
$userRepo->method('findByUsername')
    ->with('admin')
    ->willReturn(new User(['password' => password_hash('secret', PASSWORD_BCRYPT)]));
$service = new AuthService($userRepo);
$token = $service->login('admin', 'secret');
$this->assertNotEmpty($token);
```

参考：`examples/AuthServiceTest.php.template` | `references/unit-test-conventions.md`

### 第 5 步：验证执行

```bash
# Docker 内执行（默认）—— 仅启动隔离的 `test` service
docker compose --profile test build test
docker compose --profile test run --rm test vendor/bin/phpunit \
    --configuration /var/www/html/unit_tests/phpunit.xml --testdox

# 指定单个测试类
docker compose --profile test run --rm test vendor/bin/phpunit --filter AuthServiceTest \
    --configuration /var/www/html/unit_tests/phpunit.xml --testdox

# 无 Docker 执行（PHP 已安装）
vendor/bin/phpunit --configuration unit_tests/phpunit.xml --testdox
```

| 模式 | 命令 | 场景 |
|------|------|------|
| **Production**（`--prod`） | `docker compose` | 运行测试套件（默认，更快） |
| **Development**（`--dev`） | `+ docker-compose.dev.yml` | 调试 PHP 错误、使用 Xdebug |

参考：`references/execution-guide.md`

## 核心规则（快速参考）

- **Mock 替代真实依赖** —— 禁止连接数据库/HTTP/文件系统。
- **类一对一** —— `AuthServiceTest.php` → `AuthService.php`。
- **禁止 `@depends`** —— 测试应任意顺序独立运行。
- **PSR-4 命名** —— 命名空间一致，方法名描述行为。
- **`@dataProvider`** —— 多组参数化测试优先使用。
- **缓存目录** —— 必须 `/tmp/.phpunit.cache`（只读卷兼容）。
- **仅限 Docker test service** —— 单元阶段只启动 `test` service（`docker compose --profile test run --rm test`）；**绝不能** `up` app stack（nginx/php/mysql）。Mock 单元测试不需要数据库/HTTP。当合并到组合 `run_tests.sh` 时，先运行单元阶段，且不要将其置于 app stack 启动检查之后。

参考：`references/unit-test-conventions.md`

## 注意事项（关键陷阱）

- **Bootstrap 遗漏 autoloader：** 缺少 `require __DIR__.'/../vendor/autoload.php'` 导致 "Class not found"。
- **缓存目录不可写：** 必须 `/tmp/.phpunit.cache`，否则只读卷下报错。
- **误用 `@depends`：** 产生隐式依赖，级联失败。
- **连接真实数据库：** 测试不再是"单元"测试 —— 变慢且不可控。
- **为单元测试启动 app stack：** 执行 `docker compose up -d`（或将单元阶段置于应用可访问性检查之后）会启动 nginx/php/mysql —— 而 Mock 单元测试完全不需要它们，反而更慢且可能因数据库不健康而失败。只启动隔离的 `test` 容器。
- **PHP 版本不匹配：** PHPUnit 10+ 需要 PHP 8.1+。

## 相关技能

- **`lnmp-docker`** —— 定义 `test` service 和 `test` Docker stage。容器化测试执行必需。
- **`backend-apitest`** —— API 功能测试（curl 基）。
- **`backend-pagetest`** —— 页面集成测试。
- **`playwright-e2e`** —— 端到端浏览器测试，覆盖动态 UI 工作流。

