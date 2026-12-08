# OPC 插件安装模式：packed 与 dev

本文说明 `agent-bridge plugins install opc` 的两种安装模式、`npm run manifest` 的作用，以及 dev 模式下半链式安装的边界。

- 入口命令：`agent-bridge plugins install opc [--dev] [--from=<monorepo>] [--yes]`
- 实现位置：`packages/agent-bridge/src/plugins/opc-install.ts`、`packages/agent-bridge/src/commands/plugins.ts`
- 适用包：
  - `@opc/agent-bridge-plugin-opc`
  - `@opc/maintenance`
  - `@opc/capabilities`

## 0. 在 monorepo 内怎么调用

`agent-bridge` 不是 npm script，而是 `packages/agent-bridge/package.json` 里的 `bin`。
npm 通常会在根 `node_modules/.bin/agent-bridge` 创建链接，但该链接依赖 `dist/cli.js`；
如果 `npm install` 时还没 build，本地 bin 链接可能不存在，直接执行 `agent-bridge` 会落到 PATH 里的其他版本。

因此在 monorepo 内统一使用根 `package.json` 里的脚本：

```bash
npm run opc:install        # packed
npm run opc:install:dev    # dev
npm run opc:list           # 查看插件状态
npm run bridge -- connect http://127.0.0.1:8788
npm run bridge -- plugins install opc --dev --yes
```

这些脚本直接执行 `node packages/agent-bridge/dist/cli.js`，不依赖 PATH，也不会误用全局安装或 npx 拉下来的同名包。

> 不建议在 monorepo 内使用 `npx agent-bridge`：本地 bin 缺失时，npx 可能去 npm 上找同名的另一个包。
>
> 如果已经全局安装 `agent-bridge-service`，可以继续使用 `agent-bridge ...`。

## 1. 两种模式对比

| 方面 | 默认（packed） | `--dev` |
| --- | --- | --- |
| 来源 | 根目录 `dist/*.tgz`，选版本最高的一组 | monorepo 源目录 |
| 是否执行 `npm install` | 是，先在临时目录解包，再落到 `~/.agent-bridge/install/opc` | 否 |
| 插件 | 解包后软链到 `plugins/node_modules/@opc/agent-bridge-plugin-opc` | 直接软链到 `packages/opc-maintenance/packages/agent-bridge-plugin-opc` |
| 维护器 | 软链到 `install/opc/node_modules/@opc/maintenance` | 直接软链到 `packages/opc-maintenance` |
| 能力包 | 复制成真实目录到 `packs/opc-capabilities` | 真实目录，但 `dist` / `skills` 软链到源目录 |
| 版本号 | 使用 tgz 文件名里的版本 | 使用源 `package.json` 版本 |
| 是否 bump 版本 | 需要先跑 `npm run build:bump` | 不 bump |
| 是否生成 tgz | 是 | 否 |
| 构建前提 | `npm run build:bump` | `npm run build` + `npm run manifest -w @opc/capabilities` |
| 项目 release 是否自包含 | 是，复制真实文件 | 否，release 里通常保留指向源码的软链/junction |
| 典型用途 | 部署、验收、离线分发 | 开发调试、快速迭代 |

两种模式相同的地方：

- 都需要配置里已有设备凭证；首次使用需先运行一次 `agent-bridge connect <platformUrl>` 完成绑定。
- 都需要 `--yes` 才会真正安装。
- 都会写入 `[plugins.opc]`，设置 `plugin_dir`、`maintainer_dir`、`pack_dir`。
- 都会自动调用 `inspectPluginPackage()` 并写入批准字段：
  - `approved = true`
  - `approved_version`
  - `approved_entry_sha256`
- 安装后都需要**重启** `agent-bridge connect` / `serve`，插件才会加载；只等 WebSocket 重连不会重新加载插件。

## 2. `npm run manifest -w @opc/capabilities` 的作用

它执行的是：

```json
"manifest": "node scripts/gen-manifest.mjs"
```

作用不是编译代码，而是生成 `packages/opc-capabilities/manifest.json`。清单包含：

- `pack.id / version / ref / commit / minNode`
- 每个 capability 的入口文件或 skill 目录的 **sha256**
  - `dist/cli/project-scan.js`
  - `dist/mcp/server.js`
  - `skills/project-discovery`

`opc-maintain` 在安装能力包前会调用 `verifyManifest()` 校验这些 sha256。清单与实际文件不一致时会报：

```text
能力 <id> 的 sha256 不匹配
```

### 为什么 packed 模式不用手动跑

capabilities 的脚本是分开的：

```json
"build": "npm run clean && tsc -p tsconfig.json",
"manifest": "node scripts/gen-manifest.mjs",
"prepack": "npm run build && npm run manifest"
```

`npm pack` 会触发 `prepack`，自动执行 `build + manifest`。`npm run build:bump` 也会显式执行 `manifest`，所以 packed 产物里的清单是正确的。

### 为什么 dev 模式必须手动跑

dev 模式不执行 `npm pack`，不会触发 `prepack`。安装器会把 `manifest.json` **复制**到 dev 能力包目录，而把 `dist` / `skills` 软链到源码：

```text
~/.agent-bridge/packs/opc-capabilities/
├── manifest.json      # 复制（真实文件）
├── package.json       # 复制
├── README.md          # 复制
├── dist -> <monorepo>/packages/opc-capabilities/dist
└── skills -> <monorepo>/packages/opc-capabilities/skills
```

因此正确顺序是：

```bash
npm run build
npm run manifest -w @opc/capabilities
npm run opc:install:dev
```

如果先 install 再跑 manifest，`~/.agent-bridge/packs/opc-capabilities/manifest.json` 里仍是安装时复制的旧清单，后续 `opc-maintain` 仍可能 sha256 不匹配。

> `manifest.json` 是 Git 跟踪文件。dev 模式重新生成后会出现在工作区 diff 里，这是预期行为。

## 3. packed 模式的目录布局

```text
~/.agent-bridge/
├── plugins/
│   └── node_modules/
│       └── @opc/agent-bridge-plugin-opc -> ../../../install/opc/node_modules/@opc/agent-bridge-plugin-opc
├── vendor/
│   └── opc-maintenance -> ../install/opc/node_modules/@opc/maintenance
├── packs/
│   └── opc-capabilities/              # 真实目录，从 installRoot 复制
└── install/
    └── opc/
        └── node_modules/
            ├── @opc/agent-bridge-plugin-opc
            ├── @opc/maintenance
            └── @opc/capabilities
```

特点：

- 插件和维护器通过稳定路径软链到 `install/opc`。
- `opc-capabilities` 被复制成真实目录，避免 `opc-maintain` 把项目 release 做成指向 `installRoot` 的软链。
- 项目 `.opc/releases/<ref>` 是自包含的真实文件。

## 4. dev 模式的目录布局

```text
~/.agent-bridge/
├── plugins/
│   └── node_modules/
│       └── @opc/agent-bridge-plugin-opc -> <monorepo>/packages/opc-maintenance/packages/agent-bridge-plugin-opc
├── vendor/
│   └── opc-maintenance -> <monorepo>/packages/opc-maintenance
└── packs/
    └── opc-capabilities/
        ├── manifest.json      # 复制
        ├── package.json       # 复制
        ├── README.md          # 复制
        ├── dist -> <monorepo>/packages/opc-capabilities/dist
        └── skills -> <monorepo>/packages/opc-capabilities/skills
```

特点：

- 插件和维护器直接读取源码目录，改完并重新 build 后，下一次启动即可生效。
- 能力包只软链体积较大的 `dist` / `skills`，不会把 `openspec/`、`scripts/`、`node_modules/` 等整套源码带进能力包。
- `opc-maintain` 把 dev 能力包复制进项目 release 时，`dist` / `skills` 通常仍保持为软链，因此 **dev release 依赖 monorepo 源目录**，不是自包含产物。
- Windows 上目录软链会使用 junction。

## 5. 日常开发循环

### 改了插件或维护器

```bash
npm run build
npm run opc:install:dev
```

- 维护器代码通过软链立即生效。
- 如果插件入口文件变化，旧批准会失效，必须重新执行安装/批准。
- 只改维护器、且插件入口没变时，可以只 build 维护器，不必重装：

```bash
npm run build -w @opc/maintenance
```

### 改了 capabilities

```bash
npm run build
npm run manifest -w @opc/capabilities
npm run opc:install:dev
```

`manifest` 必须重新生成，安装器才会把新的清单副本放到 `~/.agent-bridge/packs/opc-capabilities`。

### 只查看状态

```bash
npm run opc:list
```

`plugins list` 会显示 `approved_version`（即使 config 里没有钉死 `version`）。

## 6. 常见问题

### 为什么装完插件后 `hello.plugins` 里没有 `opc`？

插件在 `startBridge()` 阶段加载，早于 WebSocket 会话创建；`hello.plugins` 是启动时的快照。安装后必须重启 `agent-bridge connect` / `serve`，仅仅等待 WebSocket 自动重连不会重新加载插件。

### 为什么 dev 模式重新 build 后插件被跳过？

批准绑定的是插件入口文件的 sha256。入口变化后，旧批准失效。重新运行：

```bash
npm run opc:install:dev
```

### 为什么 dev 模式一直报 sha256 不匹配？

通常是只跑了 `npm run build`，没有跑 `npm run manifest -w @opc/capabilities`，或者顺序反了。按以下顺序重试：

```bash
npm run build
npm run manifest -w @opc/capabilities
npm run opc:install:dev
```

### packed 模式提示找不到 tgz？

```bash
npm run build:bump
```

所有 tgz 会统一输出到根目录 `dist/`。安装器会按版本号选择最高的一组。

### 不在 monorepo 内怎么安装？

```bash
npm run opc:install -- --from /path/to/opc-monorepo
```

`--from` 可以指向 monorepo 根目录；dev 模式同样支持。

## 7. 命令速查

```bash
# packed：构建 + 安装 + 批准
npm run build:bump
npm run opc:install
npm run opc:list

# dev：构建 + 生成清单 + 软链安装 + 批准
npm run build
npm run manifest -w @opc/capabilities
npm run opc:install:dev
npm run opc:list

# 不在 monorepo 内
npm run opc:install -- --from /path/to/opc-monorepo

# 只查看计划，不产生文件
npm run bridge -- plugins install opc --dev
```
