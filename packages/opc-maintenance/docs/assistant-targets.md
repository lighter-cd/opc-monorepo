# 助手安装目标

当前自动安装覆盖五个助手。安装器先检测目录；`--targets auto` 只安装检测到的助手。

全局安装写用户级路径；项目级安装写 `<project>/.opc` 和项目级助手配置。项目级首批支持 opencode、CodeBuddy、Claude Code、Codex；DeepSeek Harness 仍后置。

| 助手 | 全局 skill 目录 | 项目级 skill 目录 | MCP 配置 | 备注 |
| --- | --- | --- | --- | --- |
| Claude Code | `~/.claude/skills/<id>/SKILL.md` | `<project>/.claude/skills/<id>/SKILL.md` | 全局 `~/.claude.json`；项目 `<project>/.mcp.json` | 未安装时不创建 |
| Codex | `~/.codex/skills/<id>/SKILL.md` | `<project>/.agents/skills/<id>/SKILL.md` | 全局 `~/.codex/config.toml`；项目 `<project>/.codex/config.toml` | 项目配置仅对 trusted project 生效 |
| opencode | `~/.config/opencode/skills/<id>/SKILL.md` | `<project>/.opencode/skills/<id>/SKILL.md` | 全局 `~/.config/opencode/opencode.json`；项目 `<project>/opencode.json`；均为 `mcp.servers` | V2 格式；若只有 `.jsonc`，输出手动片段 |
| DeepSeek Harness | `$DSH_HOME/skills/<id>/SKILL.md`（默认 `~/.dsh/skills`） | 暂未实现 | `$DSH_HOME/cordis.patch.yml` → `insert` `@deepseek-ai/dsh-mcp-client` | target ID `deepseek-harness`（别名 `ds-harness`）；使用 YAML patch，不是 `mcpServers` JSON |
| CodeBuddy | `~/.codebuddy/skills/<id>/SKILL.md` | `<project>/.codebuddy/skills/<id>/SKILL.md` | 全局 `~/.codebuddy/.mcp.json`；项目 `<project>/.mcp.json` | 镜像软链，并写小写 `skill.md` 兼容 |

## 原则

- 不猜测未知助手的路径；
- `--scope auto`：`ref=dev` 默认项目级，发布 ref 默认全局；显式 `--scope` 优先；
- 项目级安装写 `<project>/.opc` 和对应助手的项目级目录，不写用户全局配置；
- Codex 项目级 skill 使用 `.agents/skills`，MCP 使用 `.codex/config.toml`，只在 trusted project 生效；
- DeepSeek Harness 项目级安装仍返回“暂不支持”，不猜测路径；
- 配置解析失败时不覆盖，只输出手动片段；
- 修改前备份为 `*.bak.<timestamp>`；
- skill 优先使用 symlink 指向 release；失败回退复制；
- CodeBuddy 使用镜像软链接：目标目录为真实目录，文件逐个软链到 release，小写 `skill.md` 以相对软链指向 `SKILL.md`；软链失败时整体回退复制，避免污染 release；
- DeepSeek Harness 使用 `$DSH_HOME`（默认 `~/.dsh`）；MCP 条目以标记块幂等插入 `cordis.patch.yml`，无法安全判断原文件结构时只输出手动片段；
- Windows 与 WSL2 都按 `opc-maintain` 运行环境解析 `$HOME` / `$DSH_HOME`；Windows 不允许 symlink 时自动回退复制；WSL2 访问 Windows 侧 DSH 时需要手动设置挂载后的 `DSH_HOME`；
- MCP 配置使用当前安装根的稳定路径：全局 `~/.opc/current/dist/mcp/server.js`，项目 `<project>/.opc/current/dist/mcp/server.js`；回滚时只需切换 `current`。

### 平台边界

- 同一环境内（Windows 原生，或 Linux / WSL2 内）自动安装可直接使用；
- WSL2 里的 `opc-maintain` 写 Windows 原生 DSH 的配置时，`node` 可执行文件和 `server.js` 路径不在同一命名空间；不要依赖自动写入，应在 Windows 侧运行 `opc-maintain`，或手动写 Windows 可用的 `command` / `args`；
- 原生 Windows 直接运行 `node dist/cli/opc-maintain.js install ...`；
- Windows 不允许 symlink 时，skill / CLI shim / `current` 会自动回退为复制。

## 手动片段

如果自动写入失败，把安装器输出的 JSON / TOML 片段粘贴到对应配置文件，然后重启助手。

MCP server 命令示例：

```json
{
  "mcpServers": {
    "opc-projects": {
      "type": "stdio",
      "command": "/usr/bin/node",
      "args": ["/home/<user>/.opc/current/dist/mcp/server.js"]
    }
  }
}
```

DeepSeek Harness 使用 YAML patch：

```yaml
- insert:
    - id: mcp-opc-projects
      name: '@deepseek-ai/dsh-mcp-client'
      config:
        serverName: opc-projects
        transport: stdio
        command: "/usr/bin/node"
        args: ["/home/<user>/.opc/current/dist/mcp/server.js"]
```
