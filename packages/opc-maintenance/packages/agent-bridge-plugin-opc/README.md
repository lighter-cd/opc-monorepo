# @opc/agent-bridge-plugin-opc

`agent-bridge` 的 OPC 设备维护插件。

## 安装与批准

开发期该包只以本地目录/本地 tarball 形式使用，**不发布到 npm**。
插件不会被自动安装或自动启用。

### 一键安装（推荐）

在 opc-monorepo 内（或加 `--from`）执行：

```bash
# packed：读取 monorepo/dist/*.tgz
agent-bridge plugins install opc --yes

# dev：软链源目录，不生成/解包 tgz；需先 build，capabilities 还需 manifest
agent-bridge plugins install opc --dev --yes

# 不在 monorepo 内
agent-bridge plugins install opc --from /path/to/opc-monorepo --yes
```

该命令会同时安装 `@opc/agent-bridge-plugin-opc`、`opc-maintenance`、`opc-capabilities`，
写入 `[plugins.opc]`，并完成批准。需要已有绑定配置（先运行一次 `agent-bridge connect <platformUrl>`）。

### 手动安装

设备用户也可以手动执行：

1. 安装本地 tarball 到插件目录：
   ```bash
   mkdir -p ~/.agent-bridge/plugins
   cd ~/.agent-bridge/plugins
   npm install --no-save /path/to/opc-monorepo/dist/opc-agent-bridge-plugin-opc-*.tgz
   ```
2. 在 `~/.agent-bridge/config.toml` 显式配置：
   ```toml
   [plugins.opc]
   enabled = true
   package = "@opc/agent-bridge-plugin-opc"
   protocol_version = 1

   [plugins.opc.options]
   maintainer_dir = "~/.agent-bridge/vendor/opc-maintenance"
   pack_dir = "~/.agent-bridge/packs/opc-capabilities"
   allow_apply_forget = false
   ```

   `version` 是可选项；如果填写，必须与本地 tarball 内 `package.json` 的版本完全一致，否则插件会被跳过。
3. 运行批准命令并阅读警告：
   ```bash
   agent-bridge plugins approve opc --yes
   ```

插件以当前用户权限运行，可以读写本机文件、启动子进程。只批准你信任的包；包版本或入口变化后需要重新批准。

## 方法

- `capabilities.status`
- `capabilities.install`
- `capabilities.rollback`
- `projects.scan`
- `projects.profile`
- `projects.forget`

方法语义见 `opc-maintenance` 的 `docs/maintenance-contract.md`。

## 协议

插件通过 stdio 逐行 JSON 与 agent-bridge 通信：

- `init` → `ready`
- `invoke` → `result`
- `shutdown`

stdout 只放协议 JSON，日志走 stderr。
