# OPC Monorepo

OPC 全栈 Node.js 单仓库，使用 npm workspaces + Turborepo 统一管理。

- Node.js >= 24（当前环境 `v26.13.1`）
- 包管理器：npm（根目录单一 `package-lock.json`）
- 任务编排：Turborepo
- 前端/服务端均为 TypeScript + ESM

## 目录

| 路径 | 包名 | 作用 |
| --- | --- | --- |
| `packages/agent-bridge` | `agent-bridge-service` | Agent Bridge 设备侧 CLI/WebSocket 服务，保留 shaylanwu 上游来源 |
| `packages/agent-bridge/site` | `agent-bridge-site` | Agent Bridge 文档站（Astro/Starlight） |
| `apps/opc-hub` | `opc-hub` | 平台侧：设备绑定、任务下发、WebSocket 网关与浏览器看板 |
| `apps/opc-program-agent` | `opc_agent` | OPC 编程 Agent（Claude Agent SDK / OpenAI 等） |
| `packages/opc-capabilities` | `@opc/capabilities` | 设备能力层：项目扫描 CLI、MCP server、skills |
| `packages/opc-maintenance` | `@opc/maintenance` | 设备维护执行器：能力包生命周期、助手配置、项目记录删除 |
| `packages/opc-maintenance/packages/agent-bridge-plugin-opc` | `@opc/agent-bridge-plugin-opc` | agent-bridge 的 OPC 维护插件 |

## 总体使用流程（推荐）

下面是一条从零到可用的最短路径。

### 1. 安装依赖并启动平台

```bash
npm install
npm run dev -w opc-hub        # 平台看板 http://127.0.0.1:8788
```

### 2. 构建本地包（版本自增 + 统一 tgz）

```bash
npm run build:bump
# 六个本地包的 patch 版本各 +1，构建后把 tgz 统一放到根目录 dist/
```

### 3. 首次绑定设备（只需一次）

```bash
# 发布/验收模式：运行时直接用已安装的 agent-bridge CLI
# 另开一个终端；绑定成功后可以 Ctrl+C，安装插件不要求保持连接
agent-bridge connect http://127.0.0.1:8788

# 如果本机还没有全局安装 agent-bridge-service，用本地 dist 的 fallback：
npm run bridge -- connect http://127.0.0.1:8788
```

### 4. 一键安装 OPC 插件

```bash
# packed：从根目录 dist/*.tgz 安装，并通过批准
agent-bridge plugins install opc --yes

# 查看结果；预期 opc 为“已批准”
agent-bridge plugins list
```

> npm 负责依赖安装与构建；插件安装和运行时都使用 `agent-bridge` CLI。
> 本机未全局安装时，把 `agent-bridge` 换成 `npm run bridge --`。

这一步会同时安装 `@opc/agent-bridge-plugin-opc`、`opc-maintenance`、`opc-capabilities`，
写入 `[plugins.opc]`，并绑定插件版本与入口 sha256。

### 5. 重新连接，加载插件

```bash
# 插件在进程启动时加载；安装完成后需要重新 connect
agent-bridge connect http://127.0.0.1:8788
```

平台侧确认设备的 `hello.plugins` 包含 `opc` 及其方法后，就可以发起维护请求。
设备 hello 成功后 hub 会自动请求 `capabilities.status` 和 `projects.scan`；路径存在的项目会自动导入，
路径已不存在的旧记录只保留为候选。项目管理页可以点击项目进入详情。

### dev 模式（源码即时生效）

dev 模式下要把 **agent-bridge 源码** 和 **release CLI** 区分开：

- 不要用 `agent-bridge`：它通常指向 release 的 `dist/cli.js`。
- 用 `npm run bridge:dev` / `npm run dev:bridge` / `npm run opc:install:dev`，这些脚本通过 `tsx` 直接运行 `packages/agent-bridge/src/cli.ts`。
- OPC 插件、维护器、能力包仍有运行所需的 `dist` / `manifest`，所以仍要先编译它们；dev 模式不是“完全无 build”。

```bash
# 编译 OPC 包（plugin / maintenance / capabilities）
npm run build
npm run manifest -w @opc/capabilities

# 用 tsx 运行源码 CLI 完成 dev 安装（软链到源目录，不生成 tgz）
npm run opc:install:dev
npm run opc:list:dev

# 长连接开发：tsx watch，修改 agent-bridge src 后自动重启
npm run dev:bridge -- connect http://127.0.0.1:8788
```

dev 模式会把插件和维护器软链到源目录，能力包的 `dist`/`skills` 也指向源目录。
重新 build 后如果插件入口变化，需要重新执行一次安装/批准。

> `agent-bridge` 适合发布/验收；`npm run bridge:dev` 适合开发源码。
> 不建议 `npx agent-bridge`：本地 bin 缺失时可能命中 npm 上同名的其他包。

## 常用命令

```bash
npm install            # 根目录安装全部 workspace 依赖
npm run typecheck      # turbo run typecheck
npm run build          # turbo run build（含文档站）
npm test               # turbo run test
npm run dev            # turbo run dev（长驻任务）

# release：优先用 agent-bridge CLI；本机未全局安装时用本地 dist fallback
npm run bridge -- plugins list
npm run opc:install
npm run opc:list

# dev：tsx 运行源码，不经过 release dist
npm run bridge:dev -- plugins list
npm run dev:bridge -- connect http://127.0.0.1:8788
npm run opc:install:dev
npm run opc:list:dev

# 只操作某个包
npx turbo run build --filter=opc-hub
npx turbo run test --filter=agent-bridge-service
npm run dev -w opc-hub
```

## 本地包构建（版本自增）

六个本地包支持 `build:bump`：先把当前 patch 版本 +1，再构建，最后执行 `npm pack` 生成 tgz。

```bash
# 六个包一起（串行，避免 maintenance 与插件同时写插件 dist）
npm run build:bump

# 单个包
npm run build:bump -w opc-hub
npm run build:bump -w agent-bridge-service
npm run build:bump -w @opc/agent-bridge-plugin-opc
npx turbo run build:bump --filter=@opc/capabilities
```

版本示例：`1.0.0 → 1.0.1`、`0.2.0 → 0.2.1`、`0.1.0 → 0.1.1`。所有 `*.tgz` 统一输出到仓库根目录的 `dist/`，并已被根 `.gitignore` 忽略。

```text
dist/
├── agent-bridge-service-1.0.2.tgz
├── opc-agent-bridge-plugin-opc-0.1.1.tgz
├── opc-hub-0.1.1.tgz
├── opc_agent-1.0.1.tgz
├── opc-capabilities-0.2.1.tgz
└── opc-maintenance-0.1.1.tgz
```

> 现有 `npm run build` 不变，不会修改版本号。根级 `build:bump` 使用 `--concurrency=1` 串行执行；单独用 `turbo run build:bump` 时如需避免重复构建，也建议加 `--concurrency=1`。

## 设备侧一键安装 OPC 插件

从 monorepo 构建后，可以把插件、维护器和能力包一次安装到 `~/.agent-bridge`：

```bash
# packed：读取根目录 dist/*.tgz，运行时使用 release CLI
npm run build:bump
agent-bridge plugins install opc --yes

# dev：用 tsx 源码 CLI 安装，软链源目录，不生成/解包 tgz
npm run build
npm run manifest -w @opc/capabilities
npm run opc:install:dev
```

如果本机没有全局安装 `agent-bridge`，packed 模式可以改用本地 dist：

```bash
npm run bridge -- plugins install opc --yes
```

该命令会写入 `[plugins.opc]` 并完成批准。首次使用仍需先运行一次
`agent-bridge connect <platformUrl>` 完成设备绑定；之后可以在不连接的情况下安装。

packed 与 dev 的差异、`npm run manifest` 的作用、dev release 的软链边界，见
[docs/opc-plugin-install-modes.md](docs/opc-plugin-install-modes.md)。

## 远程仓库

| remote | URL | 用途 |
| --- | --- | --- |
| `origin` | `git@gitee.com:witink_frontier/opc-monorepo.git` | 默认 pull/push 目标；`master` 跟踪 `origin/master` |
| `github` | `https://github.com/lighter-cd/opc-monorepo.git` | 次要镜像；pull/push 必须显式写 remote 名 |
| `agent-bridge-upstream` | `https://github.com/shaylanwu/agent-bridge.git` | agent-bridge 上游参考，仅用于同步 |

默认分支为 `master`：

```bash
# 默认远程（Gitee）
git pull
git push

# 次要远程（GitHub），必须显式指定
git pull github master
git push github master
```

## 本地运行

```bash
# 平台看板（默认 127.0.0.1:8788）
npm run dev -w opc-hub

# Agent Bridge
npm run dev -w agent-bridge-service
```

`opc-hub` 的数据目录仍是 `apps/opc-hub/data`（已从旧目录迁移，未纳入 Git）。

## 上游同步

agent-bridge 的完整历史没有导入本仓库（按快照策略），但已保留：

- 上游远端配置：`upstream = https://github.com/shaylanwu/agent-bridge.git`（分支 `main`）
- 本地裸镜像：`.git/upstream/agent-bridge.git`
- 快照来源：旧 fork `master` @ `8dbd21c17f1e5b599fb2ca3081877019989528c5`
- 初始 diff 基线：merge-base `295b1da729cad30076ea58b252e158dc9ad8fc55`
- 最近抓取：`upstream/main` @ `954de24`（`v1.3.0-2`），旧 fork 领先 9、落后 47

后续同步方法见 [docs/upstream-sync.md](docs/upstream-sync.md)。

## 迁移说明

迁移细节、路径改写和已知注意事项见 [docs/migration-notes.md](docs/migration-notes.md)。

## License

MIT，见 [LICENSE](LICENSE)。

```text
Copyright (c) 2026 lighter (Witink Frontier) <lighter_cd@hotmail>
```

- `packages/agent-bridge` 保留其原有的 MIT 版权声明：[LICENSE](packages/agent-bridge/LICENSE)。
- `packages/opc-program-agent/vendor/awesome_coding_skills` 等第三方 vendored 目录保留各自原始许可证。

## 注意

- `packages/agent-bridge/.github/` 下的 CI workflow 在 monorepo 中不会自动生效；根级 CI 需要另行添加 `.github/workflows/`。
- 提交规范（commitlint）与 husky 钩子已提升到仓库根目录。
- `packages/opc-program-agent/vendor/awesome_coding_skills` 已从 Git submodule 转为普通目录（固定到 `a814f868f9aac09cef3bb4f90a6409bf1e4f9d70`），以保持单一 `.git` 目录。
