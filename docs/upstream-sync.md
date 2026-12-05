# agent-bridge 上游同步

本仓库按「快照首提交」策略合并历史：monorepo 的 `master` 分支没有导入 agent-bridge 原来的提交历史。为了不丢失上游来源，保留了裸镜像和远端配置。

## 当前状态

| 项目 | 值 |
| --- | --- |
| 快照来源仓库 | `/home/lighter/projects/agent-bridge`（迁移后已删除） |
| 快照来源分支 | 旧 fork 的 `master` |
| 快照提交（fork head） | `8dbd21c17f1e5b599fb2ca3081877019989528c5` |
| fork/origin | `https://github.com/lighter-cd/agent-bridge.git` |
| upstream | `https://github.com/shaylanwu/agent-bridge.git` |
| 上游分支 | `main` |
| 本地裸镜像 | `.git/upstream/agent-bridge.git`（不在工作树中，不会提交） |
| 最近抓取 | 2026-12-05 |
| 上游 head | `954de246a3f4bd160c32cba924ea6d17ab2bbbf1`（`v1.3.0-2-g954de24`） |
| 初始 diff 基线 | `295b1da729cad30076ea58b252e158dc9ad8fc55`（fork 与 `upstream/main` 的 merge-base） |
| 关系 | 旧 fork `master` 领先 9 条、落后 `upstream/main` 47 条 |

> 迁移时 GitHub 曾超时；网络恢复后已经抓取 `upstream/main`、`upstream/develop` 等分支和 tags（最新 `v1.3.0`）。
>
> monorepo 主仓库只保留 `agent-bridge-upstream` 这一个 agent-bridge 远端；原来的 `agent-bridge-fork` 已移除。fork 地址只保留在裸镜像的 `origin` 配置中。

## 1. 抓取上游

```bash
# 在 monorepo 根目录
git -C .git/upstream/agent-bridge.git fetch upstream \
  '+refs/heads/*:refs/remotes/upstream/*' --tags

# 主仓库里的 agent-bridge-upstream 远端已存在，可直接 fetch
git fetch agent-bridge-upstream
```

抓取后先看差异：

```bash
git -C .git/upstream/agent-bridge.git log --oneline -10 upstream/main
git -C .git/upstream/agent-bridge.git diff --stat \
  295b1da729cad30076ea58b252e158dc9ad8fc55..upstream/main
```

## 2. 以补丁方式应用到 monorepo

因为 `master` 与上游没有共同祖先，不能直接 `git merge`。把上游 diff 按 `packages/agent-bridge/` 前缀应用：

```bash
cd /home/lighter/projects/opc-monorepo

# 注意：基线要用 merge-base，而不是 fork 的 head 8dbd21c。
# 从 8dbd21c 开始 diff 会把 fork 自己的 9 条本地提交当成“要回退的改动”。
# 首次同步基线：295b1da729cad30076ea58b252e158dc9ad8fc55

# 导出补丁（--binary 保留图片等二进制文件）
git -C .git/upstream/agent-bridge.git diff --binary \
  295b1da729cad30076ea58b252e158dc9ad8fc55..upstream/main \
  > /tmp/agent-bridge-upstream.patch

# 应用到 monorepo 中的 agent-bridge 子目录
git apply --directory=packages/agent-bridge -3 /tmp/agent-bridge-upstream.patch

npm run typecheck
npm test -- --filter=agent-bridge-service
git add packages/agent-bridge
git commit -m "chore(agent-bridge): sync upstream"
```

冲突时按普通补丁冲突处理。同步完成后，把本文档「当前状态」里的基线改成这次应用的 `upstream/main` SHA，并把上游 head 一并更新。

## 3. 如何确定下次的基线

首次同步的基线是 merge-base：

```bash
git -C .git/upstream/agent-bridge.git merge-base master upstream/main
# 295b1da729cad30076ea58b252e158dc9ad8fc55
```

第一次同步完成后，不要把基线改回 merge-base，而是记录「上次已经应用过的 upstream SHA」，下次只 diff 这个 SHA 到新的 `upstream/main`。若上游历史被重写，则重新计算 merge-base 或人工确认后重建基线。

## 4. 可选：以后改为保留完整历史

如果后续希望恢复 `git subtree pull`：

1. 从裸镜像或远端重新导出 agent-bridge 历史；
2. 用 `git subtree add --prefix=packages/agent-bridge ...` 重新导入（会产生新的合并提交）；
3. 以导入后的 tip 作为新基线。

当前阶段不这么做，以保持 monorepo 首提交干净、体积小。
