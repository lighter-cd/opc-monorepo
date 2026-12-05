# agent-bridge 上游同步

本仓库按「快照首提交」策略合并历史：monorepo 的 `master` 分支没有导入 agent-bridge 原来的 152 条提交。为了不丢失上游来源，迁移时保留了以下内容：

| 项目 | 值 |
| --- | --- |
| 快照来源仓库 | `/home/lighter/projects/agent-bridge`（迁移后已删除） |
| 快照来源分支 | `master` |
| 快照提交 | `8dbd21c17f1e5b599fb2ca3081877019989528c5` |
| fork/origin | `https://github.com/lighter-cd/agent-bridge.git` |
| upstream | `https://github.com/shaylanwu/agent-bridge.git` |
| 本地裸镜像 | `.git/upstream/agent-bridge.git`（不在工作树中，不会提交） |

> 迁移时本机无法访问 GitHub（`git ls-remote upstream` 超时），因此裸镜像里只有原来的 `master` 和 `refs/remotes/origin/*`；`upstream` 远端 URL 已写入镜像配置，待网络可用时再抓取。
>
> monorepo 主仓库只保留 `agent-bridge-upstream` 这一个 agent-bridge 远端；原来的 `agent-bridge-fork` 远端已移除。fork 地址仅保留在裸镜像的 `origin` 配置中。

## 1. 抓取上游

```bash
# 在 monorepo 根目录
git -C .git/upstream/agent-bridge.git fetch upstream \
  '+refs/heads/*:refs/remotes/upstream/*' --tags

# 或给主仓库加远端（二选一）
git remote add agent-bridge-upstream https://github.com/shaylanwu/agent-bridge.git
git fetch agent-bridge-upstream
```

抓取后可以先看差异：

```bash
git -C .git/upstream/agent-bridge.git log --oneline -10 upstream/master
git -C .git/upstream/agent-bridge.git diff --stat \
  8dbd21c17f1e5b599fb2ca3081877019989528c5..upstream/master
```

## 2. 以补丁方式应用到 monorepo

因为 `master` 与上游没有共同祖先，不能直接 `git merge`。把上游 diff 按 `packages/agent-bridge/` 前缀应用：

```bash
cd /home/lighter/projects/opc-monorepo

# 导出补丁（--binary 保留图片等二进制文件）
git -C .git/upstream/agent-bridge.git diff --binary \
  8dbd21c17f1e5b599fb2ca3081877019989528c5..upstream/master \
  > /tmp/agent-bridge-upstream.patch

# 应用到 monorepo 中的 agent-bridge 子目录
git apply --directory=packages/agent-bridge -3 /tmp/agent-bridge-upstream.patch

npm run typecheck
npm test -- --filter=agent-bridge-service
git add packages/agent-bridge
git commit -m "chore(agent-bridge): sync upstream"
```

冲突时按普通补丁冲突处理；确认后把 `docs/upstream-sync.md` 里的基线更新为本次 `upstream/master` 的 SHA，便于下次只 diff 新增部分。

## 3. 如何确定下次的基线

快照包含的是旧 fork 的 `master`。当上游抓取成功后：

```bash
git -C .git/upstream/agent-bridge.git merge-base master upstream/master
```

如果快照内容与上游某条提交一致，这个 merge-base 就是下次 diff 的起点。若上游历史被重写，改用「上次同步记录的 upstream SHA」作为基线，并保留在本文档中。

## 4. 可选：以后改为保留完整历史

如果后续希望恢复 `git subtree pull`：

1. 从裸镜像或远端重新导出 agent-bridge 历史；
2. 用 `git subtree add --prefix=packages/agent-bridge ...` 重新导入（会产生新的合并提交）；
3. 以导入后的 tip 作为新基线。

当前阶段不这么做，以保持 monorepo 首提交干净、体积小。
