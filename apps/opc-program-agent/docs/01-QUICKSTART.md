# 快速开始（黄金路径）

本文件是"清空记忆后也能跑通"的验收标准：只要读完 [00-OVERVIEW.md](00-OVERVIEW.md)
和本文件，就能独立完成「从零 `create`」或「已有代码 `init`」两条路径与开发闭环，
无需打开源码。

## 0. 前置条件

```bash
npm install
cp .env.example .env          # 然后编辑 .env，填入你的 DeepSeek API key
```

`.env` 关键变量（详见 README 环境变量表）：

| 变量 | 说明 | 默认 |
|------|------|------|
| `DEEPSEEK_API_KEY` | **必填** | — |
| `DEEPSEEK_MODEL` | 模型名 | `deepseek-v4-flash` |
| `DEEPSEEK_BASE_URL` | API 端点 | `https://api.deepseek.com/anthropic` |

> opc-agent 通过把 DeepSeek 变量映射到 `ANTHROPIC_*` 环境变量来驱动 Agent SDK，
> 因此代码里看到的 `ANTHROPIC_MODEL` 实际由 `.env` 的 `DEEPSEEK_MODEL` 决定。

所有命令的入口都是 `npm start -- <...>`（等价于 `tsx src/index.ts`）。

## 1. 自由 prompt 模式（不用流水线）

```bash
npm start -- "分析当前目录的代码结构"
npm start -- --tool Read,Glob -q "package.json 里有哪些依赖？"
npm start -- -p plan "重构 src/config.ts"        # plan 模式：只出计划不执行
```

> 若 prompt 以流水线命令名（`create/init/dev/ci/status`）开头，需加引号
> 或改写，否则会被当作流水线命令。

## 2. 路径 A：从零创建（两段式 `create`）

```bash
# 第一段：只出骨架
npm start -- create /path/to/project
# 第二段：文档填好后带需求再调一次 → 规划 → 开发闭环
npm start -- create /path/to/project "[user-register] 用户注册功能"
```

第一段 `create` 只造最小骨架（复制 `templates/` 文档占位 + 空 `.ai/` +
`.gitignore`），**不**生成代码脚手架、**不**装载技能、**不**建 RAG、**不**落流水线
状态，只提示作者下一步。

**作者必填**：`documents/architecture.md`（含「技能声明」段，日后 `init` 依此判别
技能）与 `documents/business/README.md`。从零项目没有 RAG、没有
`.ai/project.json`，这两份文档是规划的唯一依据。

第二段（目录已 scaffold 且带需求）才进入 `[Planner]` → dev/review → ci。**原
`plan` 命令已并入 `create`**。若目标目录已合规化（存在 `.ai/project.json`），
`create` 会拒绝并引导走 `init` / `dev` / `ci`。

## 3. 路径 B：已有代码库合规化（`init`）

```bash
# 单项目：技能由 documents/architecture.md 的「技能声明」段自动判别，无需 --skill
npm start -- init /path/to/project
# 仅重新派生约定文件（AGENTS/CLAUDE/CODEBUDDY/README），跳过 RAG 重摄取
npm start -- init /path/to/project --docs-only

# 全栈多模块（backend/ + frontend/），已初始化的模块自动跳过复用
npm start -- init /path/to/repo \
  --module "backend:lnmp-docker,lnmp-unittest;frontend:wx-native-builder" \
  --constraints vendor/awesome_coding_skills/prompts/considerations-cn.md
```

`init` 会**自动判别技能**（architecture.md 声明优先，否则按技术栈关键词推断）
→ 扫描结构 → 按 Skill 摄取代码进 RAG → 生成 `.ai/project.json` +
`project_context.md` → **派生约定文件**（AGENTS/CLAUDE/CODEBUDDY/README）
→ 自验证召回（>80% 角色通过才成功）。

`init` 面向**已有代码**，与 `create` 是两条互不相接的路径；从零项目产出代码后如需
合规化，再显式跑 `init`。

## 4. 运行一个需求（两条路径各自的入口）

**硬性规则**：每条需求**必须自带 `[id]` 标记**（小写字母/数字/连字符 slug），
否则 CLI 直接报错退出。例如 `## [user-register] 用户注册功能`。

```bash
# 从零路径：文档填好后带需求调 create（第二条）
npm start -- create /path/to/project "[user-register] 用户注册功能"
npm start -- create /path/to/project @docs/requirements.md

# 已有代码路径：init 带需求 → 合规化后直接进入迭代（无独立 plan 阶段）
npm start -- init /path/to/project "[user-register] 用户注册功能"
# 已合规化的项目再提需求：同一条 init 命令（跳过合规化，直接进入迭代）
npm start -- init /path/to/project "[order-payment] 订单支付"
```

一个需求 = 一个开发单元（一条 feature 分支），需求间依赖形成 DAG，无依赖的并行开发。

## 4.5 收敛文档里的待定问题（`creator`）

文档末尾的 `## N. 开放问题（待定）` 等你拍板：

```bash
npm start -- creator /path/to/project            # scan：列出待定问题（只读）
npm start -- creator /path/to/project plan       # 落地 .claude/skills + CLAUDE.md，调 claude plan 模式产出 .ai/plan.md
npm start -- creator /path/to/project converge   # 归并已回答的 + 写 ADR
npm start -- creator /path/to/project adr        # 只补写 ADR
```

答复写法——在待定条目**下方缩进**写 `- re:`（可写多条）：

```markdown
## 6. 开放问题（待定）

- 每日解锁次数是否限制为 1 次，待确认。
  - re: 限制为每天 1 次。
```

`converge` 把已答复的条目改写进对应小节、从待定小节移除，并在 `documents/adr/`
生成一份 ADR；未答复的保留并打印，补答后再跑一次，直到没有待定问题。

## 5. 中断后续跑

```bash
npm start -- dev    /path/to/project   # 续跑最近活跃流水线的开发/审查循环
npm start -- ci     /path/to/project   # 续跑构建 + 测试 + RAG 增量更新
npm start -- status /path/to/project   # 列出所有流水线，* 标记续跑目标
```

## 6. Docker 开发模式

```bash
docker compose build dev
docker compose run --rm dev init ./   # 容器内跑流水线（技能自动判别）
docker compose run --rm dev status ./
```

## 常用 Flags（流水线命令通用）

| Flag | 含义 |
|------|------|
| `-m/--model` | 模型名 |
| `-t/--max-turns` | 最大 Agent 轮次（默认 10） |
| `-p/--permission-mode` | `default\|acceptEdits\|bypassPermissions\|plan\|dontAsk` |
| `--tool` | 逗号分隔的允许工具（如 `Read,Edit,Bash`） |
| `--bare-cli` | 启用 cli 子代理（Bash 调 Claude Code CLI），重量级任务 |
| `--codex` | 启用 codex 子代理（Bash 调 Codex CLI） |
| `--docs-only` | `init` 专用：仅重新派生约定文件，跳过 RAG 重摄取 |
| `--constraints` | 硬性约束文档路径（如 `vendor/awesome_coding_skills/prompts/considerations-cn.md`） |
| `--module` | 多模块 init（`<name>:<skill1,skill2>` 分号分隔；显式覆盖该模块技能，单项目技能由 architecture.md 自动判别） |

## 验收自测

假设你刚接手这个项目、记忆清零：仅凭 [00-OVERVIEW.md](00-OVERVIEW.md) 和本文件，
你应该能完成——配置 API key → 从零 `create` 一个项目（两段）或对示例项目 `init`
→ 用带 `[id]` 的需求进入开发 → 理解 dev/review/ci 循环。如果某一步卡住或文档与
代码不符，**先改文档**：文档与代码冲突时以代码为准，并回到这里补上缺失的步骤。
