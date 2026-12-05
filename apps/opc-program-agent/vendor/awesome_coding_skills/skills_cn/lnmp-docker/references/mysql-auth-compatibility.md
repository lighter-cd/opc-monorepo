# MySQL 认证插件兼容性

## 插件对比

| 方面 | `caching_sha2_password` | `mysql_native_password` |
|---|---|---|
| MySQL 8.0 默认值 | 是 | 否（8.4+ 中已弃用） |
| 安全强度 | 强（SHA-256 + 带缓存响应的质询） | 中等（SHA-1 双重哈希） |
| PHP mysqlnd 支持 | 完全支持（PHP 7.4+） | 完全支持 |
| PDO_MySQL 支持 | 完全支持 | 完全支持 |
| MariaDB 客户端 CLI | 受限（需要 `--get-server-public-key` 或 SSL） | 完全支持 |
| `default-mysql-client`（Debian） | 需要 SSL 或 `--get-server-public-key` 标志 | 完全支持 |
| Docker 健康检查适用性 | 差（SSL/RSA 协商在最小化容器中会失败） | 优秀（无需 SSL 即可工作） |
| 是否需要传输加密 | 首次连接需要 RSA 密钥交换或 SSL | 否 |

## 建议

**对所有应用用户保持 `caching_sha2_password` 作为 MySQL 服务器默认值**。PHP-FPM 的 `mysqlnd` 驱动可以原生处理它。

**创建一个使用 `mysql_native_password` 的专用健康检查用户**，仅供容器编排就绪检查使用。该用户不需要数据权限（仅 `GRANT USAGE`）。

### 为什么不降级服务器默认值？

在 `my.cnf` 中修改 `default_authentication_plugin=mysql_native_password` 会为了迁就 CLI 工具而削弱所有用户的安全性。正确的做法是仅在严格必要的地方（健康检查）使用较弱的插件，在其他所有地方保持更强的默认值。

## 健康检查用户 SQL

将以下内容放在 `docker/mysql/init.sql` 的顶部，置于任何 schema 创建之前：

```sql
-- 健康检查用户，用于容器编排（使用 mysql_native_password 以兼容 CLI 工具）
CREATE USER IF NOT EXISTS '${HEALTHCHECK_USER}'@'%'
    IDENTIFIED WITH mysql_native_password BY '${HEALTHCHECK_PASSWORD}';
GRANT USAGE ON *.* TO '${HEALTHCHECK_USER}'@'%';
FLUSH PRIVILEGES;
```

实际上，由于 MySQL `init.sql` 不支持环境变量替换，应使用与 `.env` 默认值匹配的字面值：

```sql
CREATE USER IF NOT EXISTS 'healthcheck'@'%'
    IDENTIFIED WITH mysql_native_password BY 'healthcheck_pass';
GRANT USAGE ON *.* TO 'healthcheck'@'%';
FLUSH PRIVILEGES;
```

然后确保 `.env` 中有：

```env
HEALTHCHECK_USER=healthcheck
HEALTHCHECK_PASSWORD=healthcheck_pass
```

## Entrypoint 健康检查模式

在 PHP-FPM 容器的 entrypoint 脚本中，使用健康检查用户等待 MySQL 就绪：

```bash
until mysql -h"$DB_HOST" -u"$HEALTHCHECK_USER" -p"$HEALTHCHECK_PASSWORD" \
    -e "SELECT 1" --connect-timeout=5 --protocol=tcp 2>/dev/null; do
    echo "等待 MySQL..."
    sleep 2
done
```

这会测试实际的查询执行（应用层检查），而不仅仅是 TCP 端口可用性。
