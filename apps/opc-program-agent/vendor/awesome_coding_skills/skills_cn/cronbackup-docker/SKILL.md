---
name: cronbackup-docker
description: "为现有 LNMP Docker 项目添加基于 cron 的数据库备份服务。涵盖专用轻量级 cron 容器、备份脚本、crontab 调度、MySQL 就绪等待、健康检查、APT 镜像加速和环境变量。设计用于扩展 lnmp-docker 技能。"
---

# Cron 备份 Docker 服务

## 前置条件

本技能**扩展**了 `lnmp-docker` 技能。在应用任何变更之前：

1. 阅读现有的 `docker-compose.yml`，确认服务名、网络名、卷约定和 MySQL 凭据。
2. 阅读 `lnmp-docker` 技能（`SKILL.md`），了解 APT 镜像配置、健康检查用户设置和基于 Debian 的镜像约定的权威模式。
3. 阅读 `.env` 和 `.env.example`，找到 `HEALTHCHECK_USER`、`HEALTHCHECK_PASSWORD`、`MYSQL_ROOT_PASSWORD`、`MYSQL_DATABASE`、`PROJECT_NAME`、`COMPOSE_PROJECT_NAME`、`PHP_VERSION` 和 `APT_MIRROR`。

所有修改**必须**与 `lnmp-docker` 使用的基于 Debian 的 PHP 环境兼容。禁止使用 Alpine 镜像。

## 架构决策

使用一个**专用轻量级 cron 容器**，基于 `php:${PHP_VERSION}-cli` 而非复用 PHP-FPM 构建上下文。这避免了：

- 仅在备份逻辑变更时不必要的完整多阶段 PHP 镜像重建。
- 将备份基础设施与应用程序部署耦合。
- 将应用程序源代码（`./src`）挂载到不需要它的容器中。

Cron 容器仅安装 `mariadb-client`（用于 `mysqldump`）、`curl`、`gzip` 和 `cron`。专用入口点脚本使用 `lnmp-docker` 的健康检查用户等待 MySQL 就绪，然后在前台启动 cron 守护进程。

参考：`references/backup-strategy.md`

## Cron Service 定义

将 `cron` service 添加到 `docker-compose.yml`。放在现有 `mysql` service 之后。

```yaml
  # --------------------------------------------------------------------------
  # Cron — scheduled database backups
  # --------------------------------------------------------------------------
  cron:
    build:
      context: ./docker/cron
      args:
        PHP_VERSION: ${PHP_VERSION:-8.2}
        APT_MIRROR: ${APT_MIRROR:-}
    image: ${PROJECT_NAME:-project}-cron:latest
    container_name: ${COMPOSE_PROJECT_NAME:-app}-cron
    entrypoint: ["/entrypoint.sh"]
    volumes:
      - ./storage:/var/www/storage
      - ./docker/cron/backup.sh:/usr/local/bin/backup.sh:ro
      - ./docker/cron/crontab:/etc/cron.d/backup-cron:ro
    environment:
      - MYSQL_HOST=mysql
      - MYSQL_PORT=3306
      - MYSQL_DATABASE=${MYSQL_DATABASE}
      - MYSQL_USER=${MYSQL_USER}
      - MYSQL_PASSWORD=${MYSQL_PASSWORD}
      - MYSQL_ROOT_PASSWORD=${MYSQL_ROOT_PASSWORD}
      - HEALTHCHECK_USER=${HEALTHCHECK_USER:-healthcheck}
      - HEALTHCHECK_PASSWORD=${HEALTHCHECK_PASSWORD}
      - BACKUP_RETENTION_DAYS=${BACKUP_RETENTION_DAYS:-30}
      - BACKUP_DIR=${BACKUP_DIR:-/var/www/storage/backups}
    depends_on:
      mysql:
        condition: service_healthy
    healthcheck:
      test: ["CMD", "pgrep", "cron"]
      interval: 30s
      timeout: 5s
      retries: 3
    networks:
      - lnmp
    restart: unless-stopped
```

**规则：**

- **不要挂载 `./src`。** 备份脚本仅使用 `mysqldump` 和 `curl`，不涉及应用程序代码。
- **挂载 `./storage`** 以在宿主机文件系统上持久化备份。
- **将 `backup.sh` 和 `crontab` 以只读方式挂载**（`:ro`），以便在宿主机上编辑而无需重建镜像。
- **传递 `HEALTHCHECK_USER` 和 `HEALTHCHECK_PASSWORD`** 来自 `lnmp-docker`，以便入口点无需 root 凭据即可等待 MySQL。
- **健康检查** 通过 `pgrep cron` 监控 cron 守护进程。
- **网络** 必须是 `lnmp` —— 与 `lnmp-docker` 定义的同一网络。
- **镜像名** 遵循 `lnmp-docker` 的 `{PROJECT_NAME}-cron` 约定。
- **容器名** 遵循 `lnmp-docker` 的 `{COMPOSE_PROJECT_NAME}-cron` 约定。

参考：`examples/docker-compose.cron-snippet.yml`

## Cron Dockerfile

创建 `docker/cron/Dockerfile`。这是基于 `php:${PHP_VERSION}-cli`（不是 `-fpm`）的单阶段构建。

```dockerfile
ARG PHP_VERSION=8.2
FROM php:${PHP_VERSION}-cli

ARG APT_MIRROR
RUN if [ -n "$APT_MIRROR" ]; then \
        sed -i "s/deb\.debian\.org/${APT_MIRROR}/g" /etc/apt/sources.list.d/debian.sources 2>/dev/null || \
        sed -i "s/deb\.debian\.org/${APT_MIRROR}/g" /etc/apt/sources.list; \
    fi

RUN apt-get update && apt-get install -y --no-install-recommends \
        mariadb-client \
        curl \
        gzip \
        cron \
    && rm -rf /var/lib/apt/lists/*

COPY entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

ENTRYPOINT ["/entrypoint.sh"]
```

**规则：**

- APT 镜像替换逻辑与 `lnmp-docker` 的 PHP Dockerfile 相同 —— 同时支持 DEB822 格式和传统 `sources.list`。
- 使用 `mariadb-client`（不是 `default-mysql-client`），因为它在 Debian 上开箱即用地提供 `mysqldump` 和 `mysqladmin`，并原生支持 `mysql_native_password`。
- `entrypoint.sh` 在构建时复制到镜像中并设置为入口点。
- 不编译 PHP 扩展 —— CLI 镜像仅用于其 Shell 环境和 Debian 基础。

参考：`examples/Dockerfile.cron`

## Cron 入口点脚本

创建 `docker/cron/entrypoint.sh`：

```bash
#!/bin/sh
set -e

# Wait for MySQL to be fully ready (using low-privilege healthcheck user)
echo "Waiting for MySQL at ${MYSQL_HOST}..."
until mysqladmin ping -h"${MYSQL_HOST}" \
    -u"${HEALTHCHECK_USER:-root}" \
    -p"${HEALTHCHECK_PASSWORD:-${MYSQL_ROOT_PASSWORD}}" \
    --silent 2>/dev/null; do
    echo "MySQL is not ready yet - waiting..."
    sleep 2
done
echo "MySQL is ready."

# Install crontab and start cron daemon in foreground
crontab /etc/cron.d/backup-cron
exec cron -f -L 2
```

**规则：**

- 使用 `mysqladmin ping` 配合健康检查用户进行就绪检查。这与 `lnmp-docker` 使用低权限用户进行编排的模式一致。
- 仅在 `HEALTHCHECK_USER` 未设置时回退到 root 凭据。
- `cron -f` 在前台运行守护进程，以便 Docker 可以跟踪进程。
- `-L 2` 设置日志级别。
- crontab 从只读绑定挂载的 `/etc/cron.d/backup-cron` 安装。

参考：`examples/entrypoint.sh`

## 备份脚本模板

创建 `docker/cron/backup.sh`：

```bash
#!/bin/bash
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-/var/www/storage/backups}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-30}"
TIMESTAMP=$(date +"%Y%m%d_%H%M%S")
BACKUP_FILE="${BACKUP_DIR}/backup_${TIMESTAMP}.sql.gz"

mkdir -p "${BACKUP_DIR}"

echo "[$(date)] Starting backup..."
if mysqldump -h "${MYSQL_HOST}" -u root -p"${MYSQL_ROOT_PASSWORD}" \
    --single-transaction --routines --triggers \
    "${MYSQL_DATABASE}" | gzip > "${BACKUP_FILE}"; then
    echo "[$(date)] Backup completed: ${BACKUP_FILE}"
    # Optional: notify application via internal API
    # curl -s -X POST "http://nginx/api/backup/log" -H "Content-Type: application/json" \
    #      -d "{\"file\":\"${BACKUP_FILE}\",\"status\":\"success\"}" || true
else
    echo "[$(date)] Backup failed!"
    exit 1
fi

# Remove backups older than retention period
find "${BACKUP_DIR}" -name "backup_*.sql.gz" -type f -mtime +${RETENTION_DAYS} -delete 2>/dev/null || true
echo "[$(date)] Backup process completed."
```

**自定义点：**

- **Dump 选项：** 添加 `--databases` 进行多数据库转储、`--events` 用于计划事件，或如果用户缺少 `PROCESS` 权限则添加 `--no-tablespaces`。
- **通知端点：** 取消注释并调整 `curl` 行，将备份结果 POST 到应用程序。
- **压缩：** 如果可用，将 `gzip` 替换为 `zstd` 以获得更快的压缩速度。
- **额外备份目标：** 添加 `rsync` 或 `rclone` 步骤以实现异地复制。
- **备份文件名：** `backup_` 前缀用于保留策略的 `find` 模式 —— 两者需同时修改。

参考：`examples/backup.sh.template`

## Crontab 模板

创建 `docker/cron/crontab`：

```cron
# Database backup — runs nightly at 02:00
0 2 * * * /bin/bash /usr/local/bin/backup.sh >> /var/log/backup.log 2>&1

```

**规则：**

- 文件**必须**以换行符结尾 —— Debian cron 会静默忽略没有换行符的文件。
- 备份脚本路径必须与 `docker-compose.yml` 中的绑定挂载目标一致。
- 日志追加到容器内的 `/var/log/backup.log`；除非添加卷挂载，否则容器重启后日志不会持久化。
- 根据需要调整调度（例如，每 6 小时一次的 `0 */6 * * *`）。

参考：`examples/crontab.template`

## 环境变量

在 `.env.example`（以及 `.env`，如果存在）中的 `# Backup` 部分添加以下变量：

```env
# Backup
BACKUP_RETENTION_DAYS=30
BACKUP_DIR=/var/www/storage/backups
```

以下变量已由 `lnmp-docker` 定义并被本技能复用 —— **不要**重复添加：

- `PHP_VERSION` — used for the cron container base image.
- `APT_MIRROR` — used for Debian package mirror acceleration in the cron Dockerfile.
- `HEALTHCHECK_USER`, `HEALTHCHECK_PASSWORD` — used for MySQL readiness checks.
- `MYSQL_HOST` (hardcoded to `mysql` in compose), `MYSQL_DATABASE`, `MYSQL_USER`, `MYSQL_PASSWORD`, `MYSQL_ROOT_PASSWORD` — used by the backup script.
- `PROJECT_NAME`, `COMPOSE_PROJECT_NAME` — used for image and container naming.

## 与 `lnmp-docker` 集成

本技能不得与 `lnmp-docker` 的任何规则重复或冲突：

- **网络：** Cron service 加入 `lnmp` 网络，与 `lnmp-docker` 定义的同一桥接网络。
- **MySQL 就绪：** 入口点使用来自 `lnmp-docker` 的 `HEALTHCHECK_USER` / `HEALTHCHECK_PASSWORD`。Cron service 还指定 `depends_on: mysql: condition: service_healthy`，以便 Docker Compose 等待 MySQL 健康检查通过。
- **APT 镜像：** Dockerfile 应用与 `lnmp-docker` 的 PHP Dockerfile 相同的 `APT_MIRROR` 替换模式。
- **镜像命名：** 遵循 `${PROJECT_NAME}-cron:latest` 约定。
- **容器命名：** 遵循 `${COMPOSE_PROJECT_NAME}-cron` 约定。
- **卷挂载：** 使用与 `lnmp-docker` 的 PHP service 存储挂载一致的 `./storage`。

激活时，Claude 应同时阅读 `lnmp-docker` 和本技能，然后将所有更改应用到目标项目。
