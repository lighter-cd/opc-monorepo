# `.dockerignore` 规则 — 详细参考

项目根目录中的 `.dockerignore` 文件可防止运行时数据、开发覆盖文件和非必要文件被包含在 Docker 构建上下文中。这一点至关重要，因为生产阶段中的 `COPY src/ .` 指令可能会将宿主机上 `src/` 内存在的过期 `runtime/` 或 `storage/` 目录一并复制进去。

## 必需条目

每个 LNMP 项目**至少**需要包含以下内容：

```dockerignore
# 运行时数据 — 作为 volume 挂载，绝不打包进镜像
src/runtime/
src/storage/

# 环境文件
.env
.env.local
.env.*.local

# 开发和测试 compose 覆盖文件
docker-compose.dev.yml
docker-compose.test.yml
docker-compose.override.yml

# 测试套件 — 由测试服务以只读方式挂载
unit_tests/
API_tests/
run_tests.sh

# 版本控制和文档
.git/
.gitignore
*.md

# IDE 和操作系统产物
.idea/
.vscode/
.DS_Store
Thumbs.db
```

可以追加项目特定的条目（例如 `node_modules/`、`*.log`），但上述条目不可移除。

## 为什么这很重要

- 没有 `.dockerignore` 的情况下，从项目根目录执行 `docker build` 会将**所有**文件——包括 `runtime/`、`storage/`、`.git/` 和测试套件——作为构建上下文发送给 Docker 守护进程，增加构建时间和镜像大小。
- 如果宿主机上存在 `runtime/` 或 `storage/` 目录（来自之前的 `docker compose up`），它们的内容会被复制到镜像中，并在运行时覆盖命名卷挂载，导致过期数据或权限错误。

参见：`examples/.dockerignore.template`
