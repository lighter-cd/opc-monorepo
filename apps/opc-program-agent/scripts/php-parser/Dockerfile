# PHP 符号解析镜像：nikic/php-parser 的常驻执行环境。
# 构建: docker build -f scripts/php-parser/Dockerfile -t php-parser:latest scripts/
#   （网络受限时: --build-arg REGISTRY=docker.m.daocloud.io）
# 用法: docker run --rm -v <project>:/workspace:ro -i php-parser:latest < /tmp/files.txt
# （stdin 为相对 /workspace 的文件路径列表，输出单个 JSON 对象）
ARG REGISTRY=docker.io
FROM ${REGISTRY}/php:8.2-cli

# composer（官方安装器）+ zip（composer 下载 dist 包必需）
RUN sed -i 's|deb.debian.org|mirrors.aliyun.com|g; s|security.debian.org|mirrors.aliyun.com|g' \
      /etc/apt/sources.list.d/debian.sources \
    && apt-get update \
    && apt-get install -y --no-install-recommends unzip libzip-dev \
    && docker-php-ext-install zip \
    && rm -rf /var/lib/apt/lists/* \
    && php -r "copy('https://getcomposer.org/installer', '/tmp/composer-setup.php');" \
    && php /tmp/composer-setup.php --install-dir=/usr/local/bin --filename=composer --quiet \
    && rm /tmp/composer-setup.php

WORKDIR /app

# 依赖（仅运行时解析库，无 dev）；网络受限时走国内镜像
RUN composer config -g repo.packagist composer https://mirrors.aliyun.com/composer/ \
    && composer require --no-interaction --no-progress --prefer-dist nikic/php-parser friendsofphp/php-cs-fixer

# 解析脚本
COPY php-parse.php /app/php-parse.php

ENTRYPOINT ["php", "/app/php-parse.php"]
