---
name: thinkphp-8
description: "为 LNMP Docker 环境中的 ThinkPHP 8 项目强制执行目录结构、配置规范和编码风格约定。涵盖目录布局、路由语法、控制器/模型/验证器命名，以及关键配置文件模板。设计用于与 lnmp-docker 和 lnmp-test 技能配合使用。"
---

# ThinkPHP 8 项目规范（thinkphp-8）

## 概述

为 LNMP Docker 环境中的 ThinkPHP 8 项目定义**标准化的目录结构、关键配置模板和编码约定**，确保所有使用 `lnmp-docker` 容器化的 ThinkPHP 8 项目具有一致的结构和质量。

### 适用场景

- 在 LNMP Docker 环境中**新建 ThinkPHP 8 项目**时生成完整骨架。
- 为已有 ThinkPHP 8 项目补充缺失的配置文件或修正不符合规范的代码。
- 审查代码时检查路由语法、控制器/模型/验证器命名是否正确。

### 不适用场景

- 非 ThinkPHP 框架（Laravel、Django 等）。
- ThinkPHP 6 或更早版本（结构差异较大）。
- Docker 环境搭建本身 —— 由 `lnmp-docker` 技能负责。

### 协作技能

本技能通常与以下技能**配合使用**，三者共同构成完整的 LNMP + ThinkPHP 8 + 测试技术栈：

| 技能 | 职责 |
|------|------|
| `lnmp-docker` | 定义 Docker 环境和 `src/` 目录结构。本技能定义 `src/` **内部**的内容。 |
| `lnmp-test` | 提供测试规范。测试文件位于 `unit_tests/` 和 `API_tests/`（`src/` 外部）。 |

## 操作指令（SOP）

当需要创建或规范 ThinkPHP 8 项目结构时，严格遵循以下顺序：

### 第 1 步：创建项目目录结构

确保项目根目录下存在以下完整结构。所有 PHP 代码**必须**位于 `src/` 目录内（即 Docker 构建时 `COPY` 的根目录）：

```
/（项目根目录）
├── src/                          # ← Docker 构建时 COPY 到 /var/www/html
│   ├── app/
│   │   ├── common/               # 共享模型、服务、验证器（可选）
│   │   ├── command/              # 自定义 ThinkPHP 控制台命令
│   │   ├── controller/           # 控制器（参见下文命名约定）
│   │   ├── middleware/           # 自定义中间件
│   │   ├── model/                # 模型
│   │   ├── service/              # 服务层（业务逻辑）
│   │   └── validate/             # 验证器
│   ├── config/                   # 框架配置文件
│   ├── extend/                   # 扩展类库（可选）
│   ├── public/                   # Web 入口 + 静态资源
│   │   ├── index.php             # Web 入口文件
│   │   └── static/               # 静态资源（CSS/JS/图片）
│   ├── route/                    # 路由定义文件
│   │   └── app.php               # 主路由文件（可按需增加）
│   ├── vendor/                   # Composer 依赖（构建产物，**不提交**）
│   ├── think                     # CLI 入口文件
│   ├── composer.json             # **必须**存在于此处供 Docker builder 阶段使用
│   └── composer.lock             # 构建产物
├── unit_tests/                   # 单元测试（由 lnmp-unittest 管理）
├── API_tests/                    # API 功能测试（由 backend-apitest 管理）
├── docker/                       # Docker 配置（由 lnmp-docker 管理）
├── docker-compose.yml            # 环境编排（由 lnmp-docker 管理）
├── .env                          # 环境变量（不提交）
└── run_tests.sh                  # 测试执行器（由 lnmp-test 管理）
```

> **规则：** `vendor/` 目录在构建时生成，**绝不提交**到版本控制。项目根目录下无任何 PHP 源文件（全部在 `src/` 内）。

参考：`examples/index.php.template` | `examples/think.template`

### 第 2 步：生成关键配置文件

以下每个配置文件都有对应的 `.template` 文件，可直接复制使用。

#### 2a. Web 入口（`src/public/index.php`）

**必须**极简。框架初始化前不得添加任何逻辑（禁止 Log 调用、自定义检查等）。

```php
// src/public/index.php（完整文件见模板）
(new App())->http->run()->send();
```

参考：`examples/index.php.template`

#### 2b. CLI 入口（`src/think`）

```php
#!/usr/bin/env php
// src/think（完整文件见模板）
(new App())->console->run();
```

参考：`examples/think.template`

#### 2c. 日志配置（`src/config/log.php`）

**必须**使用绝对路径和实时写入，确保 Docker 兼容性。

```php
// src/config/log.php（完整文件见模板）
'path' => '/var/www/html/runtime/log/',
'realtime_write' => true,
```

> **原因：** 绝对路径避免 `runtime_path()` 返回空值。`realtime_write` 确保日志在 Docker 中实时可见。

参考：`examples/log.php.template`

#### 2d. 数据库配置（`src/config/database.php`）

必须从环境变量（`.env`）读取，默认值与 `lnmp-docker` 服务名匹配：

```php
// src/config/database.php（完整文件见模板）
'hostname' => env('DB_HOST', 'mysql'),
'database' => env('DB_DATABASE', 'app'),
```

参考：`examples/database.php.template`

#### 2e. 应用配置（`src/config/app.php`，仅关键设置）

```php
// src/config/app.php（完整文件见模板）
'app_debug' => env('APP_DEBUG', false),
'url_route_on' => true,
'default_timezone' => 'Asia/Shanghai',
```

参考：`examples/app.php.template`

#### 2f. 缓存配置（`src/config/cache.php`）

控制数据缓存（查询缓存、页面缓存、API 缓存）。默认驱动为 `file`，缓存文件存储在 `runtime/cache/`。**必须**使用绝对路径确保 Docker 兼容性（与 `log.php` 保持一致）。

```php
// src/config/cache.php（完整文件见模板）
'default' => 'file',
'stores' => [
    'file' => [
        'path' => '/var/www/html/runtime/cache/',
    ],
],
```

参考：`examples/cache.php.template`

### 第 3 步：生成路由文件

生成 `src/route/app.php`（完整结构见模板）。

**路由语法规则：**
- 使用 `/` 分隔控制器和方法：`Route::get('path', 'module.Controller/method');`
- **禁止** `@` 分隔符（如 `admin.DashboardController@stats`）。
- **禁止** 闭包路由用于业务逻辑（仅限简单的测试路由可使用闭包）。
- 路由路径中使用 `-` 作为单词分隔符（如 `/api/admin/audit-logs`）。

参考：`examples/route-app.php.template`

### 第 4 步：遵循编码约定

#### 控制器命名

- 位置：`src/app/controller/`（或子目录如 `admin/`、`teacher/`）。
- 类名：PascalCase，以 `Controller` 结尾：`AuthController`、`DashboardController`。
- 方法名：camelCase：`loginPage()`、`batchImport()`、`unreadCount()`。
- 路由可访问的方法使用 `public function`。

#### 模型命名

- 位置：`src/app/model/`（或 `src/app/common/model/`）。
- 类名：PascalCase，与数据库表名单数形式对应：`User`、`Journal`、`Classroom`。
- 模型关联使用 ThinkORM 方法（`hasMany`、`belongsTo` 等）。

#### 验证器命名

- 位置：`src/app/validate/`（或 `src/app/common/validate/`）。
- 类名：PascalCase，以 `Validate` 结尾：`LoginValidate`、`UserValidate`。
- **必须**使用验证器类处理所有输入验证，禁止在控制器中写内联验证代码。

#### 中间件

- 优先使用框架内置中间件。
- 自定义中间件放 `src/app/middleware/`。
- 在 `src/app/middleware.php`（全局）或路由组中注册。

#### 异常处理

- 使用 `app/ExceptionHandle.php` 统一 JSON 错误响应。
- 生产环境绝不暴露堆栈追踪。

#### 禁止实践

- **禁止**拼接 SQL 字符串 —— 使用 ORM 查询构建器或参数化查询。
- **禁止**在模板中写原生 PHP —— 使用 ThinkPHP 模板引擎。
- **禁止**在控制器中直接访问 `$_GET`、`$_POST`、`$_SERVER` —— 使用 `request()` 辅助函数或 `Request` 注入。
- **禁止**在应用完全初始化前调用 `Log::info()` 等 Facade（例如在 `index.php` 中 `$app->http->run()` 之前）。

## 核心规则（快速参考）

- **`src/` 是唯一 PHP 源码根目录** —— 无任何 PHP 文件存在于 `src/` 之外。
- **`vendor/` 不提交** —— 构建时生成。
- **路由语法** —— 使用 `/` 分隔符，禁止 `@`。
- **控制器** —— `*Controller`（PascalCase），方法 camelCase。
- **模型** —— `*`（PascalCase，表单数对应），使用 ORM 关联。
- **验证器** —— `*Validate`（PascalCase），禁止内联验证。
- **日志路径** —— 绝对路径 `/var/www/html/runtime/log/`。
- **数据库凭据** —— 从环境变量读取，默认匹配 `lnmp-docker`。

## 注意事项（关键陷阱）

- **入口文件过早调用 Facade：** `index.php` 在 `(new App())->http->run()->send()` 之前禁止任何 `Log::info()` 等调用，此时应用尚未初始化。
- **日志路径解析失败：** 使用相对路径可能导致 `runtime_path()` 返回空值。**必须**使用绝对路径 `/var/www/html/runtime/log/`。
- **路由使用 `@` 分隔符：** ThinkPHP 6 支持 `@`，但 ThinkPHP 8 推荐 `/` 分隔符且社区标准已迁移。新旧混用会导致不一致。
- **控制器中写内联验证：** 违反关注点分离原则，导致代码难以维护和测试。必须使用独立的验证器类。
- **拼接 SQL：** 直接拼接字符串会导致 SQL 注入风险。始终使用 ORM 查询构建器。
- **`composer.json` 不在 `src/` 下：** `lnmp-docker` 的 Dockerfile 在 `src/` 目录执行 `composer install`。如果 `composer.json` 在根目录而非 `src/` 内，构建将失败。

## 相关技能

- **`lnmp-docker`** —— 提供 Docker 环境和 `src/` 目录要求。本技能定义 `src/` **内部**的内容。
- **`lnmp-unittest`** —— PHP 单元测试。测试文件位于项目根目录的 `unit_tests/`（`src/` 外部）。
- **`backend-apitest`** —— API 功能测试。测试文件位于 `API_tests/`。
- **`backend-pagetest`** —— 页面集成测试。测试文件位于 `page_tests/`。
