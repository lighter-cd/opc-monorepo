---
name: slimframework-4
description: "为 Slim Framework 4 微框架项目强制执行目录结构、路由规范和编码约定。涵盖项目骨架、PSR-7 请求/响应处理、路由定义、中间件架构、依赖注入容器配置。设计用于与 lnmp-docker 和 backend-apitest 技能配合使用。"
structureRules:
  php_public: public/index.php
  php_config: config
  php_src: src
fileRolePrompts:
  public/index.php: 这是 Slim 4 唯一入口（front controller），初始化 App 并 $app->run()，不含业务逻辑。
  config/routes.php: 这是路由定义文件，使用 Controller::method 字符串语法，可 $app->group() 分组，支持 {id:[0-9]+} 参数约束。
  config/dependencies.php: 这是 PHP-DI 容器定义文件，声明所有类的构造注入绑定。
  config/settings.php: 这是应用配置（db、app key、日志等），从环境变量读取。
  config/middleware.php: 这是 PSR-15 中间件注册文件，顺序敏感——addRoutingMiddleware 在 addErrorMiddleware 之前。
  config/database.php: 这是 cycle/database 配置，非 ORM SQL 构建器，提供 select/insert/update/delete 链式查询。
  src/Controller/*: 这是 Slim 4 控制器，返回 ResponseInterface，构造注入依赖，不含业务逻辑，禁止 echo 和 $_GET/$_POST。
  src/Service/*: 这是业务逻辑层 Service，被 Controller 调用，可注入 Repository，禁止直接操作数据库。
  src/Middleware/*: 这是 PSR-15 中间件，实现 MiddlewareInterface，处理请求/响应 pipeline 横切逻辑。
  src/Repository/*: 这是数据访问层，封装 cycle/database 查询，返回领域对象，不包含业务逻辑。
ingestPriority: [php_config, php_src, php_public]
excludePaths:
  - static # 静态资源目录（如 src/public/static）：与业务逻辑无关，探索只到文件名存在性层面，不摄取内容
---

# Slim Framework 4 项目规范（slimframework-4）

## 概述

Slim Framework 4 是一个轻量级 PHP 微框架，基于 **PSR-7**（HTTP 消息接口）、**PSR-11**（依赖注入容器）和 **PSR-15**（HTTP 中间件）标准构建。本技能为 LNMP Docker 环境中的 Slim Framework 4 项目强制执行标准化结构、路由规范和编码约定。

### 适用场景

- 在 LNMP Docker 环境中**新建 Slim 4 项目**时生成完整骨架。
- 为已有 Slim 4 项目补充缺失的配置文件或修正不符合规范的代码。
- 构建 RESTful API 或微服务时定义路由和中间件架构。

### 不适用场景

- 全栈框架（Laravel、ThinkPHP 等）—— 需要模板引擎、ORM 等内置功能时不应使用 Slim。
- Slim 3 或更早版本（API 差异较大）。
- Docker 环境搭建本身 —— 由 `lnmp-docker` 技能负责。

### 协作技能

| 技能 | 职责 |
|------|------|
| `lnmp-docker` | 定义 Docker 环境和 `src/` 目录结构。本技能定义 `src/` **内部**的内容。 |
| `backend-apitest` | API 功能测试。Slim 通常用于构建 API，与其天然配合。 |
| `backend-pagetest` | 页面集成测试（可选，如果 Slim 项目包含服务端渲染页面）。 |

## 操作指令（SOP）

当需要创建或规范 Slim 4 项目结构时，严格遵循以下顺序：

### 第 1 步：创建项目目录结构

确保项目根目录下存在以下完整结构：

```
/（项目根目录）
├── src/                          # 应用源代码
│   ├── Middleware/                # 自定义中间件（PSR-15）
│   ├── Controller/               # 控制器（Action 类）
│   ├── Service/                  # 服务层（业务逻辑，可选）
│   ├── Repository/               # 数据仓储层（可选）
│   └── Response/                 # 响应构建器（可选）
├── config/                       # 配置文件
│   ├── settings.php              # 应用设置
│   ├── dependencies.php          # DI 容器定义
│   ├── middleware.php            # 全局中间件注册
│   └── database.php              # 数据库层配置（Cycle Database）
├── public/                       # Web 入口 + 静态资源
│   └── index.php                 # 前端控制器（所有请求入口）
├── templates/                    # 模板文件（可选，如使用 Twig）
├── logs/                         # 日志文件
├── var/
│   └── cache/                    # 路由缓存等（可选）
├── vendor/                       # Composer 依赖（构建产物，不提交）
├── docker/                       # Docker 配置（由 lnmp-docker 管理）
├── composer.json
├── docker-compose.yml            # 环境编排（由 lnmp-docker 管理）
└── .env                          # 环境变量（不提交）
```

**关键路径规则：**
- `public/index.php` 是**唯一入口**，所有 HTTP 请求通过 Web 服务器重写至此文件。
- `src/` 存放所有应用源代码（控制器、中间件、服务等）。
- `config/` 存放框架配置（容器定义、中间件注册、应用设置）。
- `vendor/` 由 Composer 在构建时生成，**绝不提交**。

参考：`examples/index.php.template`

### 第 2 步：安装依赖与生成入口文件

#### 2a. Composer 依赖

```json
{
    "require": {
        "php": ">=8.0",
        "slim/slim": "^4.15",
        "slim/psr7": "^1.6",
        "php-di/php-di": "^7.0",
        "php-di/slim-bridge": "^3.4",
        "monolog/monolog": "^3.0",
        "cycle/database": "^2.4"
    },
    "autoload": {
        "psr-4": {
            "App\\": "src/"
        }
    }
}
```

> **说明：** `slim/psr7` 提供 PSR-7 实现。`php-di/php-di` + `php-di/slim-bridge` 提供依赖注入容器。`monolog/monolog` 提供日志记录。`cycle/database` 提供轻量级 SQL 查询构建器（非 ORM，仅语义化 SQL 封装）。

#### 2b. 前端控制器（`public/index.php`）

**必须**作为所有 HTTP 请求的唯一入口。

```php
// public/index.php（完整文件见模板）
$app = AppFactory::create();

// 注册中间件和路由
(require __DIR__ . '/../config/middleware.php')($app);
(require __DIR__ . '/../config/routes.php')($app);

$app->run();
```

参考：`examples/index.php.template`

### 第 3 步：配置依赖注入、中间件与数据库

#### 3a. 应用设置（`config/settings.php`）

```php
// config/settings.php（完整文件见模板）
'displayErrorDetails' => filter_var($_ENV['APP_DEBUG'] ?? false, FILTER_VALIDATE_BOOLEAN),
'logger' => ['name' => 'app', 'path' => __DIR__ . '/../logs/app.log'],
```

参考：`examples/settings.php.template`

#### 3b. DI 容器定义（`config/dependencies.php`）

**必须**使用 PSR-11 容器接口。推荐 PHP-DI：

```php
// config/dependencies.php（完整文件见模板）
$container->set(LoggerInterface::class, function (ContainerInterface $c) {
    return new Monolog\Logger($settings['logger']['name']);
});
$container->set(PDO::class, function () {
    return new PDO("mysql:host={$_ENV['DB_HOST']};dbname={$_ENV['DB_DATABASE']}", $_ENV['DB_USERNAME'], $_ENV['DB_PASSWORD']);
});
```

参考：`examples/dependencies.php.template`

#### 3c. 中间件注册（`config/middleware.php`）

中间件按**添加顺序**执行（先添加的外层，后添加的内层）：

```php
// config/middleware.php（完整文件见模板）
$app->addRoutingMiddleware();
$errorMiddleware = $app->addErrorMiddleware($settings['displayErrorDetails'], true, true, $logger);
```

参考：`examples/middleware.php.template`

#### 3d. 数据库层配置（`config/database.php`）

使用 **`cycle/database`** 作为数据库抽象层。它提供语义化的 SQL 查询构建器，**不强制 ORM**，仅对 PDO 做语义封装。

```php
// config/database.php（完整文件见模板）
$dbal = new DatabaseManager(new DatabaseConfig([
    'default' => 'default',
    'databases' => ['default' => ['connection' => 'mysql']],
    'connections' => [
        'mysql' => new DsnConnectionConfig(
            $env['DB_DSN'] ?? 'mysql:host=mysql;dbname=app',
            $env['DB_USERNAME'] ?? 'app',
            $env['DB_PASSWORD'] ?? 'secret',
        ),
    ],
]));
```

**查询示例（非 ORM，纯语义 SQL 构建器）：**

```php
$db = $dbal->database('default');

// 查询
$users = $db->select('*')->from('users')->where('status', 'active')->fetchAll();

// 插入
$id = $db->insert('users')->values(['name' => '机哥', 'email' => 'a@b.c'])->run();

// 更新
$db->update('users')->values(['status' => 'inactive'])->where('id', 1)->run();

// 删除
$db->delete('users')->where('id', 1)->run();
```

> **为什么用 `cycle/database` 而非 `doctrine/dbal`？**
> - `cycle/database` 更轻量，无 ORM 依赖包袱，纯粹的 SQL 语义构建器。
> - Query Builder 提供 `select()`/`insert()`/`update()`/`delete()` 链式调用，语义直观。
> - 基于 PDO，与 `lnmp-docker` 的 MySQL 服务天然兼容。

参考：`examples/database.php.template`

### 第 4 步：定义路由

路由定义在单独的 `config/routes.php` 文件中，按功能分组。

**路由语法规则：**

| 方法 | 用途 | 示例 |
|------|------|------|
| `$app->get()` | 查询资源 | `$app->get('/api/users', UserController::class . ':list')` |
| `$app->post()` | 创建资源 | `$app->post('/api/users', UserController::class . ':create')` |
| `$app->put()` | 更新资源 | `$app->put('/api/users/{id}', UserController::class . ':update')` |
| `$app->delete()` | 删除资源 | `$app->delete('/api/users/{id}', UserController::class . ':delete')` |
| `$app->patch()` | 部分更新 | `$app->patch('/api/users/{id}', UserController::class . ':patch')` |
| `$app->group()` | 路由分组 | `$app->group('/api', function (RouteCollectorProxy $group) { ... })` |
| `$app->redirect()` | URL 重定向 | `$app->redirect('/old-path', '/new-path', 301)` |

**路由定义规则：**
- 使用 `Controller::method` 字符串语法（`:` 分隔符）：`$app->get('/path', \App\Controller\UserController::class . ':list')`。
- 也支持数组语法：`$app->get('/path', [\App\Controller\UserController::class, 'list'])`。
- **禁止**直接在路由中使用闭包处理复杂业务逻辑（仅限简单测试路由可使用闭包）。
- 路由分组使用 `$app->group()`，组内使用 `RouteCollectorProxy`。
- 路由参数使用 `{name}` 语法，支持正则约束：`{id:[0-9]+}`。
- 可选参数使用 `[{id}]` 方括号包裹。
- 路由可命名：`->setName('user.list')`，用于 URL 生成。
- 路由缓存：`$routeCollector->setCacheFile('/path/to/cache.file')`。

**控制器定义规则：**
- 控制器放置于 `src/Controller/`。
- 类名使用 PascalCase，方法名使用 camelCase。
- 控制器方法签名：`function (ServerRequestInterface $request, ResponseInterface $response, array $args): ResponseInterface`。
- 控制器应通过容器统一管理依赖（构造函数注入）。

参考：`examples/routes.php.template` | `examples/UserController.php.template`

### 第 5 步：遵循编码约定与禁止实践

#### 控制器规范

```php
// src/Controller/UserController.php（完整文件见模板）
class UserController
{
    public function __construct(
        private UserService $service,
        private LoggerInterface $logger,
    ) {}
    
    public function list(ServerRequestInterface $request, ResponseInterface $response, array $args): ResponseInterface
    {
        $users = $this->service->findAll();
        $response->getBody()->write(json_encode($users));
        return $response->withHeader('Content-Type', 'application/json');
    }
}
```

- 控制器方法**必须**返回 `Psr\Http\Message\ResponseInterface`。
- 优先使用构造函数注入（PHP-DI 自动解析）。
- 控制器应保持轻量，业务逻辑委托给 Service 层。

#### 中间件规范

- 自定义中间件放置于 `src/Middleware/`，实现 `Psr\Http\Server\MiddlewareInterface`。
- 中间件签名：`function (ServerRequestInterface $request, RequestHandlerInterface $handler): ResponseInterface`。
- 可按路由、路由组或全局注册。

#### 响应规范

- 始终返回 PSR-7 Response 对象，不要使用 `echo`。
- JSON API 响应统一格式：`return $response->withHeader('Content-Type', 'application/json')`。
- 使用 `$response->withStatus()` 设置 HTTP 状态码。

#### 禁止实践

- **禁止**在路由闭包中写业务逻辑 —— 使用控制器类。
- **禁止**使用 `$_GET`、`$_POST`、`$_SERVER` —— 使用 `$request->getQueryParams()`、`$request->getParsedBody()`。
- **禁止**直接 `echo()` 输出 —— 必须返回 Response 对象。
- **禁止**在控制器中直接操作数据库 —— 使用 Repository 或 Service 层。
- **禁止**在入口文件中添加额外逻辑 —— `index.php` 只做初始化 + `$app->run()`。

#### 注释规范（PHPDoc）

所有 public/protected 方法、类、接口、trait 必须有 PHPDoc，格式对齐 phpDocumentor/PSR-5，用 php-cs-fixer 静态校验：

- **摘要**：首行一句话（行为+目的），**中文**、句号结尾。`/** 摘要。 */` 无 @tag 时允许单行。
- **@param**：`@param Type $name 描述`（**英文**），Type 用标量短名（int/bool/string/float/array/callable/iterable/mixed/null）。
- **@return**：有返回值必填 `@return Type 描述`（英文）；无返回值省略，**禁止** `@return void`。
- **@throws**：可选（英文）。
- **排序与对齐**：摘要 → 空行 → @param → @throws → @return；@param 类型/变量垂直对齐（php-cs-fixer `phpdoc_*` 规则）。
- **语言分离（RAG 召回依据）**：摘要必须中文 —— 检索对中文做 bigram 切分，英文摘要对中文查询不可见；@tag 描述保持英文（PHP 生态惯例）。
- **shell 脚本**：函数定义前一行用 `# 中文摘要。` 注释；脚本头部 banner 可保留英文。
- **格式化工具**：`.php-cs-fixer.dist.php`（docblock 规则）通过 php-parser 容器执行，禁止用 LLM 做格式清洗。

## 核心规则（快速参考）

- **PSR-7** —— 所有 HTTP 交互使用 Request/Response 对象。
- **唯一入口** —— `public/index.php` 处理所有请求。
- **容器管理** —— 依赖通过 PHP-DI 容器注入，禁止手动 `new`。
- **控制器** —— `src/Controller/`，`Controller::method` 路由语法。
- **中间件** —— PSR-15 标准，按添加顺序执行。
- **JSON API** —— 返回 `ResponseInterface` + `application/json` 头。
- **日志** —— Monolog，配置在 `config/settings.php` 中定义。
- **数据库** —— `cycle/database`（非 ORM，语义 SQL 构建器），配置在 `config/database.php` 中定义。
- **注释规范** —— PHPDoc 全覆盖：摘要中文一句话、@tag 英文、@param/@return 必填、标签排序对齐；PR 审核硬性要求（见"第 5 步 注释规范"）。
- **Composer 安装** —— `composer require slim/slim:"4.*" slim/psr7 php-di/php-di php-di/slim-bridge monolog/monolog cycle/database`。

## 注意事项（关键陷阱）

- **缺少 PSR-7 实现：** `AppFactory::create()` 需要自动检测 PSR-7 实现。未安装 `slim/psr7` 会导致运行时错误。
- **缺少容器导致控制器无法自动解析：** 未配置容器时，控制器依赖无法自动注入。必须安装 `php-di/php-di` + `php-di/slim-bridge` 或使用 `AppFactory::createFromContainer()`。
- **路由闭包臃肿：** 直接在路由中使用闭包处理业务逻辑会导致代码难以测试和维护。使用控制器类。
- **Web 服务器未配置重写：** `public/index.php` 作为前端控制器，需要 Nginx/Apache 将所有请求重写至此文件。
- **中间件添加顺序：** `addRoutingMiddleware()` 必须在 `addErrorMiddleware()` 之前添加，否则路由异常不会被错误中间件捕获。
- **未 `return` Response：** 控制器方法必须返回 `ResponseInterface`，否则 Slim 会抛出 `HttpNotFoundException`。

## 相关技能

- **`lnmp-docker`** —— 提供 Docker 环境和 `src/` 目录要求。
- **`backend-apitest`** —— API 功能测试。Slim 项目通常以 API 为主，天然配合。
- **`backend-pagetest`** —— 页面集成测试（如果 Slim 项目使用了 Twig 等模板引擎）。
- **`lnmp-unittest`** —— PHP 单元测试，使用 PHPUnit 测试控制器和 Service 层。
