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

## 能力包

- 只包含 skills、MCP、只读 CLI；
- 不包含安装器、卸载器、助手配置写入或删除实现；
- 每个入口固定 sha256；skill 使用目录哈希；
- 解压拒绝符号链接、硬链接和目录逃逸；
- 发布包固定 `ref` / `commit` / tarball sha256。

## 安装与删除

安装、备份、锁、作用域、助手配置写入和项目记录删除全部由
`opc-maintenance` 负责。`opc-capabilities` 不持有这些权限。
