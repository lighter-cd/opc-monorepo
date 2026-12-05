# opc-agent

> 一人公司式的多 Agent 研发流水线 CLI：把需求像工件一样，依次送过五个工位（Creator →
> Initializer → Planner → Developer → Reviewer → CI Operator）加工成可运行代码。后端接
> DeepSeek，前端用 Claude Agent SDK 驱动。既能从零造项目、又能接入已有项目建立知识库，
> 还保留自由 prompt 模式。

它解决的是"未来的你接手现在的项目"时的协作断裂——用固定在文件里的流程与文档，替代
依赖记忆的口头约定。

## 30 秒上手

```bash
npm install
cp .env.example .env          # 填入 DEEPSEEK_API_KEY
# 路径 A（从零）：create 出骨架 → 自行填充文档 → 带需求再调 create 完成规划与实施
npm start -- create ./my-project
# …填充 my-project/documents/architecture.md（含「技能声明」）与 documents/business/README.md
npm start -- create ./my-project "[user-register] 用户注册功能"

# 路径 B（已有代码）：init 合规化（可带需求直达迭代）
npm start -- init ./existing-project
npm start -- init ./existing-project "[user-register] 用户注册功能"
```

## 去哪看细节

| 我想了解 | 看这里 |
|----------|--------|
| 一张图 + 工位职责表（先读这个） | [docs/00-OVERVIEW.md](docs/00-OVERVIEW.md) |
| 命令用法 + 黄金路径（能跑通） | [docs/01-QUICKSTART.md](docs/01-QUICKSTART.md) |
| 每个 Agent 的输入/输出/职责、流程图 | [docs/02-WORKFLOW.md](docs/02-WORKFLOW.md) |
| Skill 包规范（`SKILL.md` Schema） | [docs/03-SKILL-SPEC.md](docs/03-SKILL-SPEC.md) |
| RAG 设计与增量更新规则 | [docs/04-RAG.md](docs/04-RAG.md) |
| 从零 / 维护 / 接手三种阶段 | [docs/05-PHASES.md](docs/05-PHASES.md) |
| `.ai` 目录权威契约 | [docs/agent_struct.md](docs/agent_struct.md) |
| 为什么这样设计（决策记录） | [docs/adr/](docs/adr/) |

## 环境变量

| 变量 | 说明 | 默认 |
|------|------|------|
| `DEEPSEEK_API_KEY` | **必填** | — |
| `DEEPSEEK_MODEL` | 模型名 | `deepseek-v4-flash` |
| `DEEPSEEK_BASE_URL` | API 端点 | `https://api.deepseek.com/anthropic` |
| `REGISTRY` | Docker 基础镜像源（仅构建时用） | `docker.io` |

## 技术栈

- [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview) — Agent 运行时
- [citty](https://unjs.io/packages/citty) — CLI 框架（零依赖）
- Node 24+ 原生 TypeScript 类型剥离（无编译步骤，`tsx` 直接跑）
- 文件型 RAG — JSON 索引 + 关键词检索（CJK 二元组分词），无外部依赖
