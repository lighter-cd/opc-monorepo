# Nginx Configuration Guide (LNMP)

## PHP-FPM Forwarding

The core directive for connecting Nginx to PHP-FPM:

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

- `php:9000` is the Docker service name and PHP-FPM port.
- `SCRIPT_FILENAME` must resolve to the PHP source root inside the PHP container (e.g., `/var/www/html/public`).
- `fastcgi_read_timeout` should match PHP's `max_execution_time`.

## ThinkPHP Pathinfo Routing

ThinkPHP uses pathinfo-style URLs. The `location /` block must rewrite all non-file requests to `index.php`:

```nginx
location / {
    try_files $uri $uri/ /index.php$is_args$args;
}
```

This supports both:
- Clean URLs: `/api/admin/users`
- Query string URLs: `/index.php?s=/api/admin/users`

## Static Resource Handling

### Mode 1: Direct Static File Serving (Recommended for Production)

Nginx serves static files directly from its own filesystem, bypassing PHP-FPM entirely:

```nginx
location /static/ {
    alias /var/www/html/public/static/;
    expires 30d;
    add_header Cache-Control "public, immutable";
    access_log off;
}
```

**Prerequisite:** Static assets must be COPYed into the Nginx image at build time via `Dockerfile.nginx`, or served through a shared volume.

### Mode 2: Reverse Proxy All Requests

All requests (including static files) go through PHP-FPM. Simpler configuration but lower performance:

```nginx
location / {
    try_files $uri $uri/ /index.php$is_args$args;
}
```

No separate static resource location block needed. PHP handles everything.

**Recommendation:** Use Mode 1 in production. Nginx serves static files significantly faster and reduces PHP-FPM load.

## Security Response Headers

Add these to the `server` block, or within `location /` as appropriate:

```nginx
add_header X-Frame-Options "DENY" always;
add_header X-Content-Type-Options "nosniff" always;
add_header X-XSS-Protection "1; mode=block" always;
add_header Referrer-Policy "strict-origin-when-cross-origin" always;
add_header Content-Security-Policy "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:;" always;
```

Notes:
- `X-Frame-Options: DENY` prevents clickjacking.
- `X-Content-Type-Options: nosniff` prevents MIME type sniffing.
- `Content-Security-Policy` should be adjusted per project. The above is a reasonable baseline for server-rendered apps using inline styles/scripts.
- The `always` parameter ensures these headers are sent even on error responses.

## Sensitive Path Blocking

Prevent access to directories and files that must never be publicly accessible:

```nginx
# Block runtime directory (ThinkPHP logs, cache, sessions)
location ^~ /runtime/ {
    deny all;
    return 404;
}

# Block vendor directory (Composer dependencies)
location ^~ /vendor/ {
    deny all;
    return 404;
}

# Block config directory
location ^~ /config/ {
    deny all;
    return 404;
}

# Block app directory (PHP application source)
location ^~ /app/ {
    deny all;
    return 404;
}

# Block specific sensitive files
location ~ ^/(\.env|composer\.json|composer\.lock)$ {
    deny all;
    return 404;
}

# Block all dot-files (except .well-known for ACME/SSL)
location ~ /\.(?!well-known) {
    deny all;
}
```

The `^~` prefix ensures these location blocks take priority over regex matches, preventing accidental bypass.

## Gzip Compression

Enable compression for text-based responses:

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

## Building Nginx with a Custom Dockerfile

Instead of using `image: nginx:X.Y` with volume-mounted configuration, build a custom Nginx image:

```dockerfile
ARG NGINX_VERSION=1.25
FROM nginx:${NGINX_VERSION}

COPY docker/nginx/default.conf /etc/nginx/conf.d/default.conf

# Optional: package static assets into the image for production
COPY src/public/static /var/www/html/public/static

EXPOSE 80
```

**Benefits:**
- Configuration is immutable and versioned with the code.
- No host filesystem dependency at runtime.
- Static assets can be served directly without shared volumes.

In `docker-compose.yml`, use `build:` instead of `image:` for the Nginx service. No volume mount is needed for the configuration file.
