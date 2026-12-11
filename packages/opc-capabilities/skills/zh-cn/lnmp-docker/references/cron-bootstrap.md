# PHP Cron 引导策略 — 详细规则

每个 LNMP 项目**必须**在 `docker/php/crontab` 包含一个 crontab 占位文件，即使尚未定义任何定时任务。这样可以确保 cron 基础设施始终到位，新任务只需编辑一个文件并重新构建即可添加。

## 必需文件：`docker/php/crontab`

一个空的 crontab 占位文件（必须以尾随换行符结尾——Debian cron 会静默忽略末尾无换行符的文件）：

```cron
# 应用 cron 任务 — 在下方添加条目
# 示例：*/5 * * * * www-data cd /var/www/html && php think schedule:run >> /dev/null 2>&1

```

## Dockerfile 规则

**production（生产）**阶段必须安装 `cron` 并将 crontab 打包进镜像：

```dockerfile
RUN apt-get update && apt-get install -y --no-install-recommends \
        cron \
        ...
    && rm -rf /var/lib/apt/lists/*

COPY docker/php/crontab /etc/cron.d/app-cron
RUN chmod 0644 /etc/cron.d/app-cron && crontab /etc/cron.d/app-cron
```

**entrypoint** 必须在 `exec "$@"` 之前启动 cron 守护进程。参见：`examples/entrypoint.sh`。

## 约束条件

- `cron` 必须在运行时的 `apt-get install` 块中安装（而非 builder 阶段）。
- crontab 文件在构建时打包——**不要**在运行时通过 volume 挂载它。
- COPY 的目标路径（`/etc/cron.d/app-cron`）可以使用项目特定的名称，但必须位于 `/etc/cron.d/` 目录下。
- `chmod 0644` 是强制要求——Debian cron 会忽略具有组写或全局写权限的文件。
- 文件**必须**以尾随换行符结尾。

参见：`examples/Dockerfile.php.template`
