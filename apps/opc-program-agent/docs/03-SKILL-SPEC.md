# Skill 包规范（SKILL.md）

Skill 让 InitializerAgent"带着眼镜看代码"：它知道项目遵循什么框架规范，看到
`src/index.ts` 就知道这是入口而非普通配置。一个 Skill 就是一个包含 `SKILL.md`
的目录，遵循 Claude skills 规范。

## 1. 加载位置

Skill 实际存放在两处，由 `src/core/skill-manager.ts` 解析：

- **仓库内置**：`vendor/awesome_coding_skills/skills_cn/`（中文）、`.../skills_en/`
  （英文）。例如 `typescript-node`、`slimframework-4`、`lnmp-docker`、
  `wx-native-builder`、`backend-apitest`、`hard-constraints` 等。
- **目标项目挂载**：`create` / `init` 会把选中的 Skill **符号链接**到目标项目的
  `<project>/.claude/skills/<id>/`，SDK 子进程实际从这里读取。

解析顺序（`SkillManager.loadSkill`）：先查 `<project>/.ai/skills.json` 清单的
`skillDirs` → 再走默认链 `<project>/.claude/skills`、`<project>/.ai/skills`、
`~/.claude/skills`、`~/.opc-agent/skills`。还兼容旧格式 `<id>.json`。

## 2. SKILL.md Schema

`SKILL.md` = YAML frontmatter + 正文约定。frontmatter 示例（取自内置
`typescript-node`）：

```markdown
---
name: typescript-node
description: Node.js + TypeScript CLI 项目规范（erasableSyntaxOnly，nodenext）
structureRules:
  src: src
  entry: src/index.ts
  cli: src/cli.ts
  tests: tests
fileRolePrompts:
  src/index.ts: 这是项目的入口文件，负责启动 CLI。
  src/cli.ts: 这是 CLI 命令定义文件，使用 citty 定义命令与参数。
  src/*.ts: 这是 TypeScript 源码文件，遵循 nodenext + erasableSyntaxOnly 规范。
  tests/*: 这是测试文件。
ingestPriority: [entry, cli, src]
---
# 约定

- TypeScript: module nodenext, strict, erasableSyntaxOnly
- 导入路径必须带 .ts 扩展名
- 代码使用中文注释
```

### 字段含义

| 字段 | 类型 | 作用 |
|------|------|------|
| `name` | string | Skill 名（也作为 id 兜底） |
| `description` | string | 简介，用于自动选 Skill 时的打分 |
| `structureRules` | `{ role: path }` | 标准结构 → 实际路径映射。Initializer 用 `matchStructure` 把每个 role 校准到真实路径（含 `others` 兜底桶） |
| `fileRolePrompts` | `{ pathPattern: prompt }` | 文件路径模式 → 角色提示，摄取时喂给 LLM 让摘要更准。支持精确文件、`dir/*` 目录前缀、`dir/*` 目录后缀匹配（更特化者胜） |
| `ingestPriority` | string[] | 摄取优先级（先业务逻辑后配置）；`prioritizeFiles` 按此排序 |
| `excludePaths` | string[] | 不进 RAG 的静态资源路径（单段名匹配任意层级同名目录，多段按 exact/前缀） |

正文（`---` 之后）的每行约定会被解析为 `conventions`；若 frontmatter 已声明
`conventions` 则优先。

## 3. 多 Skill 并列（无主次）

多个 Skill 被选中时（**由 `init` 自动判别**：`documents/architecture.md` 的
「技能声明」段优先，否则按技术栈关键词推断；仅多模块 `--module` 支持内联显式指定），
`SkillManager.mergeSkills` 把它们视为**等价**引用，确定性合并：

- `structureRules` / `fileRolePrompts`：键并集，重复键**后声明者覆盖**（确定性规则，非优先级）。
- `conventions` / `ingestPriority` / `excludePaths`：去重保序并集。
- `roleSource()` 记录每个文件角色提示的**出处 Skill**（provenance），未命中任何
  pattern 的中性归 `"other"`，绝不伪造归属。

> **注意**：Skill 不再被 symlink / 复制进目标项目的 `.claude/skills`。目标项目通过
> `.ai/skills.json` 的 `skillDirs` manifest 或默认搜索链解析真实 Skill 目录
> （见「2. 加载顺序」）。`create` 不挂载任何 Skill。

## 4. 写一个 Skill

最小可用 Skill 只需 `name` + `description` + 少量 `conventions`；要参与结构校准与
角色感知摄取，再补 `structureRules` / `fileRolePrompts` / `ingestPriority`。把目录
放进 `vendor/awesome_coding_skills/skills_cn/<id>/` 即可被自动发现。
