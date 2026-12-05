---
name: lnmp-docker
description: "配置与调试 LNMP（Linux, Nginx, MySQL, PHP‑FPM）Docker 环境。当用户需要从零搭建 PHP Docker 开发环境、将现有 PHP 项目容器化（含 Composer）、编写 PHP 多阶段 Dockerfile、配置 MySQL 容器健康检查及专用健康检查用户、解决 MySQL 8 认证兼容性（caching_sha2_password / mysql_native_password / Navicat 旧客户端）、排查 PHP‑FPM 502 连接故障、或配置 Nginx fastcgi_param SCRIPT_FILENAME 时触发。不适用于非 Docker 的 PHP/nginx 问题、非 PHP 的 Docker 技术栈、或 PHP 单元测试。"
structureRules:
  docker_php: docker/php
  docker_nginx: docker/nginx
  docker_mysql: docker/mysql
  docker_compose: docker-compose.yml
  docker_env: .env
  php_src: src
fileRolePrompts:
  docker/php/Dockerfile: 这是 PHP 多阶段构建 Dockerfile（builder→production→test→dev），含 composer 安装、ext 启用、entrypoint、cron 引导。
  docker/nginx/default.conf: 这是 Nginx 配置，必须正确设置 fastcgi_param SCRIPT_FILENAME，缺失会导致 502/404。
  docker/mysql/init.sql: 这是 MySQL 初始化脚本，创建应用用户和 mysql_native_password 健康检查用户（兼容旧客户端）。
  docker-compose.yml: 这是 LNMP 服务编排，含 nginx/php/mysql 三服务 + mysql_data/php_runtime/php_storage 卷 + test profile。
  .env: 这是环境变量（不可提交），含 DB 连接、APP_KEY、端口等敏感配置。
  src/*: 这是 PHP 源码目录，内含 composer.json，COPY 到镜像中。
ingestPriority: [docker_env, docker_compose, docker_php, docker_nginx, docker_mysql, php_src]
---
<!-- SPDX-License-Identifier: GPL-2.0-only -->
<!-- Copyright (C) 2024-2026 lighter_cd@witink_frontier -->
# LNMP Docker 环境专家
## 概述
您是使用基于 Debian 的镜像和多阶段构建来构建稳健、生产级 LNMP Docker 环境的专家。
本技能涵盖：MySQL 8 认证兼容性、健康检查、PHP 扩展策略、构建优化、多项目端口规划以及镜像版本管理。
## 操作指令（分步标准作业程序 SOP）
当被要求设置或修改 LNMP Docker 环境时，请严格遵循以下顺序：

> **Backend root 位置说明。** 本技能生成的每个产物（`docker-compose.yml`、`.env`、`src/`、`docker/`、
> `.dockerignore`，以及来自 `lnmp-unittest` / `backend-apitest` / `backend-pagetest` 的同级测试目录）
> 都位于 **backend root** 中。在单栈项目中，backend root 就是仓库根目录。在 **full-stack monorepo**
> 中，后端代码与客户端（`frontend/`、`mobile/` 等）分离，backend root 为 `backend/` 目录；
> 将整个栈创建在该目录下，使 `test` service 的 `./unit_tests` 绑定挂载和同级测试套件
> 相对于同一目录解析 —— 而非仓库根目录。

### 第 1 步：环境与版本规划
1. 先 Read `examples/.env` 获取定义的 `PHP_VERSION`、`MYSQL_VERSION`、`NGINX_VERSION`（无需询问用户）。
2. 定义 `PROJECT_NAME` 并规划宿主机端口（`NGINX_PORT`、`MYSQL_PORT`）：**优先从 `examples/.env` 中读取，如与其他项目冲突再修正**。
3. 检查并处理 `.env` 文件：
   - 如果 `.env` 不存在，则根据 `examples/.env` 创建。
   - 如果 `.env` 已存在，则将 `examples/.env` 中的内容合并进去（保留现有配置，补充缺失项）。
   - **规则：** 除非存在 `.env.committable`，否则绝对不能提交 `.env` 文件。
### 第 2 步：目录与 Dockerignore 设置
1. 确保 PHP 代码严格放置在 `src/` 目录内（包含 `composer.json`）。
2. 创建 `docker/php`、`docker/nginx`、`docker/mysql/conf.d` 目录。`docker/mysql/init.sql` 将在第 4 步中创建为文件。
3. 先 Read `references/dockerignore-rules.md`，严格按其规则生成 `.dockerignore`（必须排除 `src/runtime/`、`src/storage/`、`.git/` 等）。
### 第 3 步：PHP-FPM 多阶段 Dockerfile
1. 先 Read `examples/Dockerfile.php.template` 了解多阶段构建模板结构，再根据模板生成 `docker/php/Dockerfile`。
2. 实现 4 阶段构建：**Builder (构建器)** -> **Production (生产，默认)** -> **Test (测试)** -> **Dev (开发)**。
3. 安装**统一核心扩展**（`pdo`、`pdo_mysql`、`zip`、`intl`、`mbstring`、`opcache`、`bcmath`）。扩展安装策略参考 `references/php-extension-installation-methods.md`。
4. 处理 Cron：Read `references/cron-bootstrap.md` 了解引导策略；Read `examples/crontab.template` 后生成 `docker/php/crontab`，并将其打包进生产镜像中。
### 第 4 步：MySQL 服务配置
1. 生成 `docker-compose.yml` 中的 MySQL 服务块。
2. 先 Read `references/mysql-auth-compatibility.md` 了解认证兼容性策略，再实现认证与健康检查逻辑（另见下文**注意事项**）。
3. 生成 `docker/mysql/init.sql` 以创建应用用户和健康检查用户。
### 第 5 步：Nginx 服务配置
1. 先 Read `examples/Dockerfile.nginx.template` 和 `examples/default.conf.template`，根据模板生成 `docker/nginx/Dockerfile` 和 `docker/nginx/default.conf`。
2. Read `references/nginx-config-guide.md`，确保 Nginx 配置包含：fastcgi_pass、`SCRIPT_FILENAME`（必填项，缺失会导致 502/404）、用于 pathinfo 的 `try_files`、安全响应头以及 gzip。
### 第 6 步：Docker Compose 组装
1. 使用 `.env` 中的变量组装最终的 `docker-compose.yml`。
2. 定义强制卷：`mysql_data`、`php_runtime`（易失性/一次性）、`php_storage`（持久化）。
3. 添加 `test` profile 和 `dev` 覆盖文件（`docker-compose.dev.yml`）。
### 第 7 步：验证与输出
1. 根据**注意事项**清单审查生成的文件。
2. 向用户提供启动命令（例如 `docker compose up -d`）。
## 核心规则（快速参考）
- **代码嵌入：** 将 `COPY src/` 复制到镜像中。生产环境中绝对不要挂载源代码。仅挂载 `runtime/` 和 `storage/`。
- **扩展策略：** 核心扩展不可妥协。项目特定扩展追加在核心扩展集之后。在 builder 阶段清理 `-dev` 包。
- **Gitignore 管理：** 始终使用 `grep -qxF "$line" .gitignore || echo "$line" >> .gitignore` 向 `.gitignore` 追加内容。切勿覆盖。
- **Cron 引导：** 每个项目必须拥有 `docker/php/crontab`（即使为空，也要包含尾随换行符）。生产阶段启动 cron 守护进程。
## 注意事项（关键陷阱）
- **MySQL 8 认证：** 保持默认的 `caching_sha2_password`。绝对不要在服务器级别降级。创建一个使用 `mysql_native_password` 的专用 `healthcheck` 用户以兼容旧客户端。
- **PHP 镜像：** 仅使用基于 Debian 的 `php:${PHP_VERSION}-fpm`。不存在官方的 `php:X.Y-fpm-slim`。
- **卷属主：** 入口点必须确保在 PHP-FPM 启动前，`runtime/` 和 `storage/` 已存在且属主为 `www-data`。
- **Nginx 配置：** `SCRIPT_FILENAME` 必须在 `fastcgi_param` 中正确设置。缺失此项会导致 502/404 错误。
- **健康检查用户 SQL：** 必须挂载到 `/docker-entrypoint-initdb.d/` 以确保仅在首次启动时执行。
## 输出格式
生成新环境时，按以下结构输出结果：
1. 列出创建/修改的文件。
2. 提供所使用的确切 `.env` 配置。
3. 打印构建和启动环境的命令。
4. 提醒用户关于 MySQL 健康检查用户的策略。
