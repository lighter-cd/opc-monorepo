# 备份策略参考

## 为什么使用专用容器

Cron 备份服务使用一个独立的轻量级容器（`php:${PHP_VERSION}-cli`），而不是将备份逻辑添加到 PHP-FPM service 中。原因如下：

1. **构建独立性。** 更改备份脚本或调度不会触发完整多阶段 PHP 镜像的重建。Cron Dockerfile 在单层中安装四个包（`mariadb-client`、`curl`、`gzip`、`cron`）—— 构建在几秒内完成。

2. **关注点分离。** PHP-FPM 容器运行应用程序代码。Cron 容器运行系统维护任务。将它们混合意味着备份 cron 进程失败可能会干扰 FPM，反之亦然。

3. **最小攻击面。** Cron 容器没有 PHP 扩展、没有 Composer 依赖、没有应用程序源代码。如果被攻破，影响范围仅限于备份目录和 MySQL 凭据。

4. **不需要挂载源码。** 备份脚本使用 `mysqldump` 和可选的 `curl`。它从不接触应用程序 PHP 文件。将 `./src` 挂载到 cron 容器中会产生不必要的依赖和潜在的权限冲突。

## MySQL 就绪检查

入口点脚本在启动 cron 守护进程之前等待 MySQL：

```
mysqladmin ping -h"${MYSQL_HOST}" -u"${HEALTHCHECK_USER}" -p"${HEALTHCHECK_PASSWORD}" --silent
```

这使用了 `lnmp-docker` 的 `init.sql` 创建的低权限 `healthcheck` 用户。该用户仅有 `USAGE` 权限 —— 它可以验证 MySQL 是否接受连接，但无法读取或修改数据。

Docker Compose 的 `depends_on: mysql: condition: service_healthy` 提供了第一道门禁：在 MySQL 的健康检查通过之前，Compose 不会启动 cron 容器。入口点的等待循环提供了第二道门禁，以防健康检查过期或 MySQL service 重启。

## mysqldump 凭据

备份脚本使用 `root` 凭据（`MYSQL_ROOT_PASSWORD`）进行 `mysqldump`。这是必要的，因为：

- 带 `--routines` 和 `--triggers` 的 `mysqldump` 需要 `TRIGGER` 权限以及对 `mysql.proc` 的 `SELECT`（或 `SHOW CREATE PROCEDURE` 授权）。
- 应用程序用户（`MYSQL_USER`）通常仅在应用程序数据库上有 `ALL PRIVILEGES`，不包括 `SUPER` 或全局 `TRIGGER`。
- Root 访问确保 dump 捕获所有内容：数据、模式、例程、触发器和事件。

**锁定权限：** 创建一个仅具有所需权限的专用备份用户：

```sql
CREATE USER 'backup'@'%' IDENTIFIED BY 'backup_pass';
GRANT SELECT, SHOW VIEW, TRIGGER, LOCK TABLES, EVENT, PROCESS ON *.* TO 'backup'@'%';
FLUSH PRIVILEGES;
```

然后将备份脚本改为使用此用户而非 root。添加 `BACKUP_USER` 和 `BACKUP_PASSWORD` 环境变量。

## 自定义点

### 保留期限

`BACKUP_RETENTION_DAYS` 环境变量（默认：30）控制备份保留多长时间。`backup.sh` 中的 `find` 命令删除早于此天数的匹配 `backup_*.sql.gz` 的文件。

对于磁盘受限的环境，减少到 7 或 14 天。对于合规性要求，增加或添加异地复制后再删除。

### 备份调度

在宿主机上编辑 `docker/cron/crontab`。更改将在下次容器重启时生效（文件以只读方式绑定挂载）。常见调度：

- `0 2 * * *` —— 每天凌晨 02:00（默认）
- `0 */6 * * *` —— 每 6 小时
- `0 2 * * 1-5` —— 仅工作日夜间
- `*/30 * * * *` —— 每 30 分钟（高频，产生大量文件）

### 应用通知

取消注释 `backup.sh` 中的 `curl` 块，将备份结果 POST 到应用程序。请求通过 `lnmp` 网络上的 Nginx service 发送（例如 `http://nginx/api/backup/log`）。这允许应用程序在数据库中跟踪备份历史并在管理面板中显示。

### 额外备份目标

在 `mysqldump` 块之后添加步骤以复制备份：

- **本地副本：** `cp` 到第二个挂载点以实现冗余。
- **远程同步：** `rsync` 到 NAS 或远程服务器。
- **云存储：** `rclone copy` 到 S3、GCS 或 MinIO（需要在 Dockerfile 中安装 `rclone`）。

### 压缩

默认使用 `gzip` 以获得广泛的兼容性。如需更快压缩且压缩比相近，可替换为 `zstd`：

```bash
mysqldump ... | zstd -T0 > "${BACKUP_DIR}/backup_${TIMESTAMP}.sql.zst"
```

将 `zstd` 添加到 Dockerfile 的 `apt-get install` 行，并更新保留策略的 `find` 模式以匹配 `*.sql.zst`。

## APT 镜像加速

Cron Dockerfile 接受与 `lnmp-docker` 的 PHP Dockerfile 相同的 `APT_MIRROR` 构建参数。当在防火墙后或访问 `deb.debian.org` 较慢的区域构建时，在 `.env` 中设置 `APT_MIRROR`：

```env
APT_MIRROR=mirrors.aliyun.com
```

Dockerfile 将包源配置中的 `deb.debian.org` 替换为指定的镜像，同时支持 DEB822 格式（Debian Bookworm 及更新版本）和传统的 `sources.list` 格式（较旧版本）。
