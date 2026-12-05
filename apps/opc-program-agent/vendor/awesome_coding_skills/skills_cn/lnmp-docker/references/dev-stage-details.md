# 开发模式与 Xdebug — 详细规则

PHP Dockerfile 包含一个 **dev** 阶段（`FROM builder AS dev`），专用于需要单步调试支持的本地开发。

## 架构

- `dev` 阶段继承自 `builder`，因此所有已编译的 PHP 扩展和 Composer 依赖均已存在——无需重复构建步骤。
- Xdebug 通过 `pecl install xdebug && docker-php-ext-enable xdebug` 安装。当存在本地 `.tgz` 归档文件时优先使用（参见 `Dockerfile.php.template` 的第 4 阶段）。
- `dev` 阶段会复制应用源码和 entrypoint，但**不**安装 `cron`——开发阶段不需要定时任务。
- `production` 阶段仍然是默认阶段，完全不受此新增内容的影响。

## 启动开发环境

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d
```

## `docker-compose.dev.yml` 覆盖文件

- 将 PHP 服务的构建目标设置为 `dev`。
- 挂载 `./src` 到容器中以实现实时重载（代码修改无需重新构建即可生效）。
- 以只读方式挂载 `docker/php/xdebug.ini` 用于 Xdebug 配置。
- 将 `./runtime` 和 `./storage` 作为 bind mount 挂载，以便日志和上传文件可在宿主机上访问。

参见：`examples/docker-compose.dev.yml`

## Xdebug 配置（`docker/php/xdebug.ini`）

- 默认使用 `xdebug.start_with_request=trigger`，使调试按需激活（通过 `XDEBUG_TRIGGER` cookie 或请求头触发）。如需始终开启调试，可改为 `yes`——仅建议在短时间的排查会话中使用。
- 客户端主机设置为 `host.docker.internal`（Docker Desktop）。在未安装 Docker Desktop 的 Linux 上，改为 `172.17.0.1`。
- 日志写入 `/var/www/html/runtime/log/xdebug.log`。

参见：`examples/xdebug.ini`

## Entrypoint 开发模式逻辑

当 `APP_ENV=dev` 时，entrypoint 会：
1. 如果挂载的源码目录中的 `vendor/` 为空，则从预构建的副本填充 `vendor/`。
2. 运行 `composer install` 以确保开发依赖已安装。

参见：`examples/entrypoint.sh`
