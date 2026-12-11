# 安全边界

## 扫描

`project-scan` 与 `scan_projects` 只读取编程助手的会话元数据：

- Claude Code：`~/.claude.json` 的 `projects` 键；
- Codex：`~/.codex/sessions/**` 首行的 `session_meta.cwd`；
- opencode：opencode 数据库的 `project` 表；
- DeepSeek Harness：`$DSH_HOME/storages/workspace.json` 的 workspace 路径；
- CodeBuddy：`~/.codebuddy/projects/**/*.jsonl` 首行的 `cwd`。

不读取：

- prompt、回复、工具参数；
- 源文件内容；
- 环境变量、令牌、凭据；
- shell history、浏览器历史。

## 项目 profile 检测

`project-profile` 与 `detect_project_profile` 只读取项目结构元数据：

- `composer.json` / `package.json` 的依赖键；
- `docker-compose.yml` 等文件是否存在；
- `think`、`config/routes.php`、`views/`、`unit_tests/` 等路径是否存在；
- `<project>/.opc/capabilities.json` 的项目覆盖配置。

不读取源码正文、不执行项目命令、不写配置。

`game-doctor` 为了检查 adapter 顺序，会读取入口文件（`game.js`/`game.ts` 或 H5 的
`src/main.ts`）最多 512 KiB 的文本，只在内存里做模式匹配；不输出、不落库、不执行。

`agent-doctor` 是只读诊断：

- 读取 `package.json`、`tsconfig.json`、`.gitignore`、`.env.example`（模板文件）；
- 在 `src/` / `server/` / `app/` / `apps/` / `packages/` 下按扩展名抽样最多 200 个源文件，
  每个最多 256 KiB，用于匹配 `bypassPermissions` / `allowDangerouslySkipPermissions`；
- 只检查 `.env` 是否存在，不读取其内容；
- 不执行项目命令、不写配置、不输出源文件内容、不落库；
- 发现浏览器可见前缀（`VITE_`/`NEXT_PUBLIC_` 等）承载 API key 时只报告变量名。

`game-deploy` 默认只打印计划；只有显式 `--confirm` 才调用 `miniprogram-ci` /
`tt-minigame-ide-cli`。微信私钥只从 `WX_PRIVATE_KEY` 或 `--private-key-path` 读取，
临时私钥文件权限为 0600 并在结束后删除；不会打印私钥内容。

`c-engine-doctor` 是只读诊断：

- 读取 `CMakeLists.txt`、`CMakePresets.json`、`Dockerfile`、`.clang-tidy`、`.gitignore`；
- 在 `src/` / `source/` / `include/` / `app/` 下抽样最多 200 个 `.c`/`.h` 文件，
  每个最多 256 KiB，用于检查 SDL 入口、arena/所有权和是否在运行时调用 `sdshadercross`；
- 不执行 CMake/Docker/编译器，不写配置，不输出源码正文。

`c-engine-build` 默认只打印 Docker 命令；只有显式 `--confirm` 才执行
`docker build` / `docker run`。命令由固定模板生成，镜像名/构建类型/并行数/着色器
平台都做白名单校验；不接受任意 shell 字符串。所有构建、测试、静态分析和发布都在
容器内完成，宿主机不安装 C 工具链。

## 部署边界

- `preview`/`upload` 是显式本地部署动作，不进入 MCP；
- 上传需要平台开发者权限、密钥和 IP 白名单；
- 发布/提审仍在平台后台人工完成；
- 不要把私钥、AppSecret、开发者凭据写入仓库或 prompt。

## 能力包

- 只包含 skills、MCP、只读 CLI；
- 不包含安装器、卸载器、助手配置写入或删除实现；
- 每个入口固定 sha256；skill 使用目录哈希；
- 解压拒绝符号链接、硬链接和目录逃逸；
- 发布包固定 `ref` / `commit` / tarball sha256。

## 安装与删除

安装、备份、锁、作用域、助手配置写入和项目记录删除全部由
`opc-maintenance` 负责。`opc-capabilities` 不持有这些权限。
