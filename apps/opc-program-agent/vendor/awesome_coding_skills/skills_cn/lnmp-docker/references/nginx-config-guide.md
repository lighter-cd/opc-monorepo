# Nginx 配置指南（LNMP）

## PHP-FPM 转发

连接 Nginx 到 PHP-FPM 的核心指令：

```nginx
location ~ \.php$ {
    fastcgi_pass php:9000;
    fastcgi_index index.php;
    fastcgi_param SCRIPT_FILENAME $document_root$fastcgi_script_name;
    fastcgi_param PATH_INFO $fastcgi_path_info;
    include fastcgi_params;
    fastcgi_read_timeout 300;
    fastcgi_buffers 16 16k;
    fastcgi_buffer_size 32k;
}
```

- `php:9000` 是 Docker 服务名和 PHP-FPM 端口。
- `SCRIPT_FILENAME` 必须解析为 PHP 容器内的 PHP 源码根目录（例如 `/var/www/html/public`）。
- `fastcgi_read_timeout` 应与 PHP 的 `max_execution_time` 保持一致。

## ThinkPHP Pathinfo 路由

ThinkPHP 使用 pathinfo 风格的 URL。`location /` 块必须将所有非文件请求重写到 `index.php`：

```nginx
location / {
    try_files $uri $uri/ /index.php$is_args$args;
}
```

这支持以下两种方式：
- 干净 URL：`/api/admin/users`
- 查询字符串 URL：`/index.php?s=/api/admin/users`

## 静态资源处理

### 模式 1：直接静态文件服务（建议用于生产环境）

Nginx 直接从自己的文件系统提供静态文件，完全绕过 PHP-FPM：

```nginx
location /static/ {
    alias /var/www/html/public/static/;
    expires 30d;
    add_header Cache-Control "public, immutable";
    access_log off;
}
```

**前提条件：** 静态资源必须在构建时通过 `Dockerfile.nginx` COPY 到 Nginx 镜像中，或通过共享卷提供。

### 模式 2：反向代理所有请求

所有请求（包括静态文件）都经过 PHP-FPM。配置更简单但性能较差：

```nginx
location / {
    try_files $uri $uri/ /index.php$is_args$args;
}
```

不需要单独的静态资源 location 块。PHP 处理一切。

**建议：** 在生产环境中使用模式 1。Nginx 提供静态文件的速度明显更快，并能减少 PHP-FPM 的负载。

## 安全响应头

将这些添加到 `server` 块中，或酌情放在 `location /` 内：

```nginx
add_header X-Frame-Options "DENY" always;
add_header X-Content-Type-Options "nosniff" always;
add_header X-XSS-Protection "1; mode=block" always;
add_header Referrer-Policy "strict-origin-when-cross-origin" always;
add_header Content-Security-Policy "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:;" always;
```

说明：
- `X-Frame-Options: DENY` 防止点击劫持。
- `X-Content-Type-Options: nosniff` 防止 MIME 类型嗅探。
- `Content-Security-Policy` 应根据项目进行调整。以上是针对使用内联样式/脚本的服务端渲染应用的一个合理基线。
- `always` 参数确保即使对错误响应也会发送这些响应头。

## 敏感路径拦截

阻止对绝不能公开访问的目录和文件的访问：

```nginx
# 阻止 runtime 目录（ThinkPHP 日志、缓存、会话）
location ^~ /runtime/ {
    deny all;
    return 404;
}

# 阻止 vendor 目录（Composer 依赖）
location ^~ /vendor/ {
    deny all;
    return 404;
}

# 阻止 config 目录
location ^~ /config/ {
    deny all;
    return 404;
}

# 阻止 app 目录（PHP 应用源码）
location ^~ /app/ {
    deny all;
    return 404;
}

# 阻止特定的敏感文件
location ~ ^/(\.env|composer\.json|composer\.lock)$ {
    deny all;
    return 404;
}

# 阻止所有点文件（.well-known 用于 ACME/SSL 的除外）
location ~ /\.(?!well-known) {
    deny all;
}
```

`^~` 前缀确保这些 location 块的优先级高于正则匹配，防止意外绕过。

## Gzip 压缩

为基于文本的响应启用压缩：

```nginx
gzip on;
gzip_vary on;
gzip_proxied any;
gzip_comp_level 4;
gzip_min_length 256;
gzip_types
    text/plain
    text/css
    text/xml
    text/javascript
    application/json
    application/javascript
    application/xml
    application/xml+rss
    image/svg+xml;
```

## 使用自定义 Dockerfile 构建 Nginx

不要使用带卷挂载配置的 `image: nginx:X.Y`，而是构建一个自定义的 Nginx 镜像：

```dockerfile
ARG NGINX_VERSION=1.25
FROM nginx:${NGINX_VERSION}

COPY docker/nginx/default.conf /etc/nginx/conf.d/default.conf

# 可选：将静态资源打包进镜像用于生产环境
COPY src/public/static /var/www/html/public/static

EXPOSE 80
```

**优势：**
- 配置是不可变的，并与代码一起版本化。
- 运行时没有宿主机文件系统的依赖。
- 静态资源可以直接提供服务，无需共享卷。

在 `docker-compose.yml` 中，对 Nginx 服务使用 `build:` 而非 `image:`。不需要配置文件的卷挂载。
