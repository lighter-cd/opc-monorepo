---
name: project-discovery
description: 只读扫描本机编程助手最近使用过的项目目录，输出 OPC_PROJECT JSONL。用于 OPC 平台导入项目，不读取会话内容。
---

# Project Discovery

当用户或平台要求“发现本机最近使用过编程助手的项目目录”时使用本 skill。

## 执行

先确定能力层根目录（项目级优先，其次全局）：

```bash
OPC_ROOT="${OPC_HOME:-$HOME/.opc}"
if [ -f "$PWD/.opc/current/dist/cli/project-scan.js" ]; then OPC_ROOT="$PWD/.opc"; fi
```

只运行这一条命令，不要改写、不要添加其他扫描：

```bash
node "$OPC_ROOT/current/dist/cli/project-scan.js" --format jsonl
```

如果需要限制在某个根目录：

```bash
node "$OPC_ROOT/current/dist/cli/project-scan.js" --format jsonl --roots "$HOME/projects"
```

## 输出规则

- **原样输出 stdout**，不要总结、不要改写、不要删除行；
- 每一行以 `OPC_PROJECT ` 开头，是给平台解析的 JSONL；
- stderr 只用于进度和警告，不要合并进 stdout；
- 如果没有输出，报告“没有发现项目”，不要伪造。

## 隐私边界

这个工具只读取：

- Claude Code：`~/.claude.json` 的 `projects` 键；
- Codex：`~/.codex/sessions/**` 首行的 `session_meta.cwd`；
- opencode：`~/.local/share/opencode/opencode.db` 的 `project` 表；
- DeepSeek Harness：`$DSH_HOME/storages/workspace.json` 的 `tables.workspaces.*.path`；
- CodeBuddy：`~/.codebuddy/projects/**/*.jsonl` 首行的 `cwd`。

它**不读取** prompt、回复、工具参数、源文件内容、环境变量、令牌、shell history 或浏览器历史。
不要为了让输出“更完整”而自行扩大扫描范围或读取其他文件。
