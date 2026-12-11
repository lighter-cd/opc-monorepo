# 测试执行指南

## 在 Docker 内执行（默认）

单元测试在 `lnmp-docker` 技能定义的专属 `test` Docker service 中执行：

```bash
docker compose build test
docker compose run --rm test vendor/bin/phpunit \
    --configuration /var/www/html/unit_tests/phpunit.xml \
    --testdox
```

### 指定过滤器运行单个测试类

```bash
docker compose run --rm test vendor/bin/phpunit \
    --configuration /var/www/html/unit_tests/phpunit.xml \
    --testdox \
    --filter AuthServiceTest
```

`--filter` 支持 PHPUnit 的正则匹配，可匹配类名或方法名：

```bash
# 匹配类名
--filter AuthServiceTest
# 匹配方法名（正则）
--filter '::testLogin'
# 匹配命名空间前缀
--filter 'Tests\\Service'
```

## Docker 模式选择

`lnmp-docker` 技能提供两种 Docker 环境：

| 模式 | Compose 文件 | 使用场景 |
|------|-------------|----------|
| **Production**（`--prod`） | `docker-compose.yml` | 运行完整测试套件（默认，更快） |
| **Development**（`--dev`） | `docker-compose.yml` + `docker-compose.dev.yml` | 调试 PHP 错误、使用 Xdebug |

- **仅运行测试** → 使用 Production 模式。无开发额外开销，构建更快。
- **调试 PHP 错误** → 使用 Development 模式。Xdebug 启用，源码实时挂载。

### Dev 模式下的注意事项

当使用 `--dev` 模式运行单元测试时：
1. PHP 镜像使用 `dev` 阶段（而非 `test` 阶段），可能包含 Xdebug。
2. `./src` 以 volume 挂载，代码修改即时生效无需重建镜像。
3. 运行时性能略低于 production 模式（Xdebug 即使按需触发也有额外开销）。

## 无 Docker 执行（高级）

如果项目不使用 Docker 但已安装 PHP 和 PHPUnit：

```bash
cd /path/to/project
vendor/bin/phpunit --configuration unit_tests/phpunit.xml --testdox
```

### 前置条件

- PHP 版本 8.1+（PHPUnit 10+ 要求）。
- Composer 已安装 `phpunit/phpunit ^10.5`。
- 已运行 `composer install`。
- PHP 扩展已安装：`pdo_mysql`（如测试涉及）、`mbstring`、`intl`。

## 与 `run_tests.sh` 集成

当项目根目录的 `run_tests.sh` 组合多个测试技能时，单元测试阶段的代码结构如下：

```bash
# ---- Phase 1: Unit Tests ----
if [ "$RUN_UNIT" = true ]; then
    echo "--- Phase 1: Unit Tests (PHPUnit) ---"

    if [ ! -d "unit_tests" ]; then
        echo "[SKIP] unit_tests/ not found"
    else
        docker compose build test
        docker compose run --rm test vendor/bin/phpunit \
            --configuration /var/www/html/unit_tests/phpunit.xml \
            --testdox ${UNIT_FILTER:+--filter $UNIT_FILTER}
    fi
fi
```

参见：`examples/run_tests.sh.template`

## 常见执行问题

| 问题 | 原因 | 解决 |
|------|------|------|
| `Class "PHPUnit\..." not found` | Composer autoloader 未引入 | 检查 `bootstrap.php` 中有 `require __DIR__.'/../vendor/autoload.php'` |
| `Unable to write cache` | 缓存目录不可写 | `phpunit.xml` 中设置 `cacheDirectory="/tmp/.phpunit.cache"` |
| Test 全挂 "could not find driver" | PHP 未安装 PDO MySQL 扩展 | 在 Dockerfile 中安装 `pdo_mysql` 扩展 |
| Browser tests timeout | Playwright 测试运行平台不匹配 | 使用 `run_tests.sh --browser` 确保在正确容器中执行 |
