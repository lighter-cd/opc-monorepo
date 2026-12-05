# 迁移说明

迁移日期：2026-12-05

原来的 VS Code 多根工作区包含五个独立 Git 仓库：

- `agent-bridge`
- `opc_hub`
- `opc_program_agent`
- `opc-capabilities`
- `opc-maintenance`

现在统一到 `/home/lighter/projects/opc-monorepo`，使用 npm workspaces + Turborepo。`../../opc.code-workspace` 已改为只打开该目录。

## 历史策略

按迁移时的选择，monorepo 只做一次快照提交，不导入五个仓库的历史。旧目录在验证通过后删除。

agent-bridge 的上游来源单独保留：

- `.git/upstream/agent-bridge.git` 裸镜像
- `agent-bridge-upstream` 远端（`shaylanwu/agent-bridge`，分支 `main`）
- 快照来源：旧 fork `master` @ `8dbd21c17f1e5b599fb2ca3081877019989528c5`
- 上游同步基线：merge-base `295b1da729cad30076ea58b252e158dc9ad8fc55`

详见 [upstream-sync.md](upstream-sync.md)。

## 目录映射

| 旧路径 | 新路径 |
| --- | --- |
| `/home/lighter/projects/agent-bridge` | `packages/agent-bridge` |
| `/home/lighter/projects/opc_hub` | `apps/opc-hub` |
| `/home/lighter/projects/opc_program_agent` | `apps/opc-program-agent` |
| `/home/lighter/projects/opc-capabilities` | `packages/opc-capabilities` |
| `/home/lighter/projects/opc-maintenance` | `packages/opc-maintenance` |

## 依赖与任务

- 删除各子项目的 `package-lock.json`，根目录生成单一 `package-lock.json`。
- 根 `package.json` 的 workspaces 覆盖：
  - `apps/*`
  - `packages/*`
  - `packages/opc-maintenance/packages/*`
  - `packages/agent-bridge/site`
- Turbo 已识别 7 个包，`build` / `typecheck` / `test` 全部通过。
- 各子项目原有的 npm 安装策略字段 `allowScripts` 已合并到根 `package.json`；子项目的该字段被移除，避免 npm 警告。

## 本地数据与运行时路径

这些目录/文件原本就在各项目的 `.gitignore` 中，迁移时一并复制但不会进入 Git：

- `apps/opc-hub/data/`：SQLite 数据库（迁移前库中只有设备记录，没有 projects/tasks）
- `apps/opc-hub/public/assets/`
- `packages/opc-capabilities/.opc/`
- `packages/opc-capabilities/.opencode/`
- `packages/opc-capabilities/opencode.json`
- `packages/agent-bridge/.harness/work/`
- `packages/agent-bridge/.workbuddy/`

`opc-capabilities` 的 `.opc/current`、`.opc/bin/*`、`.opencode/skills/*` 软链以及 `installed.json` / `opencode.json` 中的绝对路径已从旧目录改写为新目录。

## 代码与配置调整

1. **Husky / commitlint 提升到根目录**
   - 根 `.husky/commit-msg` + 根 `commitlint.config.js`
   - 根 `package.json` 的 `prepare` 执行 `husky`
   - 移除 `packages/agent-bridge/package.json` 里的 `prepare: husky`，避免 workspace 安装时抢改根 hooksPath

2. **submodule 转普通目录**
   - `apps/opc-program-agent/vendor/awesome_coding_skills` 原本是 submodule（迁移前未初始化）
   - 已按 `a814f868f9aac09cef3bb4f90a6409bf1e4f9d70` 检出并转为普通文件
   - 删除 `apps/opc-program-agent/.gitmodules`
   - 来源：`git@gitee.com:witink_frontier/awesome_coding_skills.git`

3. **agent-bridge 文档站纳入 workspace**
   - `packages/agent-bridge/site` 作为 `agent-bridge-site` workspace，由 Turbo 构建
   - 删除其独立 `package-lock.json`
   - `astro build` 与 Pagefind 索引已验证通过

4. **跨项目路径**
   - `apps/opc-hub` 的 AGENTS/README/实施计划中的协议来源改为 `../../packages/agent-bridge/...`
   - `apps/opc-hub/scripts/e2e-plugin.mjs` 的默认目录改为 `../../packages/{agent-bridge,opc-maintenance,opc-capabilities}`
   - `apps/opc-hub/scripts/smoke-bridge.mjs` 的默认 bridge 目录改为 `../../packages/agent-bridge`
   - `packages/opc-capabilities/openspec/project.md` 中旧的绝对路径改为 `packages/opc-maintenance`

5. **CI**
   - `packages/agent-bridge/.github/workflows/` 仍随包保留，但 GitHub 只读取仓库根 `.github/workflows/`，所以不会自动运行
   - 需要时在根目录新建统一 CI；可先跑 `npm ci && npm run typecheck && npm test && npm run build`

## 运行状态

迁移前 `opc_hub` 有一个 `node dist/main.js` 进程，为避免 SQLite WAL 被移动/删除时损坏，已在迁移开始前停止。需要恢复时：

```bash
cd /home/lighter/projects/opc-monorepo
npm run build -w opc-hub
npm start -w opc-hub
```

## 已知注意事项

- 旧路径（如 `/home/lighter/projects/opc-capabilities`）已不存在；如有外部脚本、systemd、面板书签或编辑器配置引用旧路径，需要改为新路径。
- agent-bridge 原仓库的 GitHub Actions、semantic-release 发布流程尚未迁移到 monorepo 根级别。`packages/agent-bridge` 仍保留自己的 `.releaserc.json` 和发布配置。
- 数据库中的 `projects`/`tasks` 为空，因此没有需要批量改写的业务路径；设备记录保留。
