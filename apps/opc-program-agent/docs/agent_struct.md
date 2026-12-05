# 一人公司 Agent 项目架构说明书
## 1. 系统架构概览
本项目基于 Node.js CLI 架构，采用**确定性编排器 + 多专业 Agent** 的设计模式。系统本身不是一个大 Agent，而是一个主控程序，负责调度多个具备特定职能的 Agent 子模块协同工作。
*   **技术栈**：Node.js, TypeScript, Claude Agent SDK, Docker (环境依赖)。
*   **设计原则**：单一职责、状态机流转、增量记忆。
*   **Agent 组成**：五类专业 Agent —— `InitializerAgent`（项目接入）、`PlannerAgent`（规划）、`DeveloperAgent`（开发）、`ReviewerAgent`（审查）、`CIOperatorAgent`（集成运维）。
## 2. Agent 定义与职责定位
系统包含五种核心 Agent 类型。在概念上它们是“专业 Agent”，在代码实现上它们是“子模块”。
| Agent 名称 | 类定义标识 | 职责定位 | 核心工具 | 实例数量 |
| :--- | :--- | :--- | :--- | :--- |
| **InitializerAgent** | `InitializerAgent` | **接引员**。将遵循 Skill 规范的项目接入系统：结构校准、Skill 驱动摄取、生成项目上下文并自我验证，是整个系统的第一个典型应用场景。 | Skill Manager, File Scanner, RAGStore（文件式关键词索引）, LLM 摘要/重排 | 单例 |
| **PlannerAgent** | `PlannerAgent` | **战略家**。从需求列表识别每个独立需求，为每条分配唯一易读的 id（slug，如 `user-register`）并编写技术规格，评估资源，构建需求间依赖图。 | Search, Calculator, File Read (验证) | 单例 |
| **DeveloperAgent** | `DeveloperAgent` | **执行者**。领取单个需求（一个开发单元），编写代码，进行本地自测。 | File RW, Git, Terminal (Test), Editor | 多例 (并行, 每需求一例) |
| **ReviewerAgent** | `ReviewerAgent` | **质检员**。审查 PR 的代码变更，确保代码质量符合规范。 | Git Diff, Linter | 单例 (或复用) |
| **CIOperatorAgent** | `CIOperatorAgent` | **运维专家**。构建环境，运行集成测试，处理部署，管理知识库更新。 | Docker, HTTP Request, RAG Updater | 单例 |
*(注：Orchestrator 不被视为 Agent，它是主程序的逻辑控制层)*

### 2.1 InitializerAgent 流程（Phase 0: project onboarding）

**总流程**：`calibrate → ingest → synthesize → verify → 约定文件派生`，verify 失败则**复用旧索引 LLM 摘要重摄取一次**再 verify（闭环）。实现：`src/agents/initializer.agent.ts`，入口 `initialize(projectPath, constraintsPath?, skillIdsOverride?)`。**不再接收 `--skill` 参数**——技能由 `detectSkills` 自动判别（多模块 `--module` 的内联技能作为 override 透传）。

```
┌─────────┐   ┌──────────┐   ┌────────────┐   ┌─────────┐   ┌──────────────┐
│ 0. 锁   │ → │ 1. 技能  │ → │ 2. 校准    │ → │ 3. 摄取 │ → … → 5. verify │ → 6. 派生
│ acquire │   │ 自动判别 │   │ calibrate  │   │ ingest  │     失败 ↓ 回环  │   约定文件
└─────────┘   └──────────┘   └────────────┘   └─────────┘   复用旧摘要重摄取 │   AGENTS等
                                                                        1 次          │
```

**阶段 0：并发互斥（入口）**。`.ai/.init.lock` mkdir 原子锁——多 CLI 并发 init 只允许一个执行，其余等待（上限 5min），锁内重查 `isProjectInitialized`（等待期间另一 CLI 可能已完成）。进程崩溃的陈旧锁超 10min 回收；ENOENT（`.ai/` 尚不存在）与 EEXIST（锁竞争）必须区分，否则 ts=0 被误判为陈旧锁 → 死循环忙等（CPU 100% 永不超时）。

**阶段 1：技能自动判别与加载合并**（`detectSkills`）。优先解析 `documents/architecture.md` 的「技能声明」段（顶部 YAML `skills:` 或 `## 技能声明` bullet 列表）；无声明时退化为对 `SkillManager.listSkills()` 按技术栈关键词打分，并结合已有代码（`package.json` / `composer.json` / 文件扩展名）推断栈信号。判别结果（并列引用，无主次）用于加载并合并 `SKILL.md`（`mergeSkills` 平级合并，roleSource 不再用于 RAG）；单技能缺失记 warn 跳过，全缺报错。加载项目级 `.aiignore`（技能 excludePaths 之外的补充忽略）。

**阶段 2：结构校准 `calibrateStructure`**。技能 `structureRules` 与真实文件树匹配，产出 `structureMap: role → path`（`php_config`/`php_src`/`php_public`…，未匹配文件归入 `others` 桶）。无 structureRules 时降级：全部文件归 others，verifyRetrieval 可能失败。

**阶段 3：解析驱动摄取 `ingestFiles`**（核心，6 步）：
1. **文件清单**：按 `ingestPriority` 排序收集，others 桶垫底，路径去重，应用 excludePaths + aiignore。
2. **PHP 批量解析**：php-parser 容器一次调用全量文件（AST，精度最高）；容器不可用**降级 regex-parser**（无 AST 精度，如方法归属/行号）。
3. **候选 chunk**：二进制文件（图片/字体）跳过；符号级提取（PHP AST / 各语言 parser）。
4. **chunk 配额**：`MAX_CHUNKS=500`，每 role 保底 `ROLE_MIN_CHUNKS=20`，剩余按 ingestPriority 补充；超限 warn 不报错。
5. **LLM 补摘要**：仅对 `docblock === ""` 且旧索引无摘要的符号，**按文件分组批量调用**（每文件一次 LLM 调用覆盖全部缺失符号）。
6. **写入 chunk**：摘要优先级 `docblock 直取（零 LLM）|| 复用旧 chunk || LLM 补摘要`；docblock 直取路径的 tags 用 `extractTags` 确定性提取（零 LLM）；parser 不识别或零符号的文件走**文件级 fallback**（整文件一个 summary chunk，空摘要跳过不写）；private 符号写入但带 `visibility` 标记（检索过滤在 `store.search()`，见 §6.1）；产出 per-file summary 列表供阶段 4。

**阶段 4：上下文合成 `synthesizeContext` + `saveProjectConfig`**。以文件摘要清单为输入，LLM 在目标项目内读文件合成：
- `.ai/project.json`：projectName、structureMap（剔除 others 伪条目）、customConventions（LLM 产出优先，否则 skill.conventions）、skillIds 并列引用、`projectType: fullstack | single`（多技能=fullstack）、constraintsPath、ragVersion、时间戳。
- `.ai/project_context.md`：人类可读的上下文导览（描述 + 结构映射 + 约定）。
- ARCH chunks（`writeArchChunks`，type: "ARCH"）：架构事实独立于源码级 chunk，无文件归属，检索以 type 区分。

**阶段 5：自检 `verifyRetrieval`**。用 structureMap 自身生成测试问题（每 role 一问："请找到{role}相关的文件（如 {path}）"）→ `store.search` 取 top3 → LLM 判定相关（RAG 质检员 prompt）→ 阈值 **>80% role 相关即通过**。失败则：复用旧索引 LLM 摘要（`reuseStore`，零额外 token）**重摄取一次**（全量重建会清掉 ARCH chunks，需重写）→ 再 verify。返回 `success: verified` + ragStats。

**阶段 6：约定文件派生 `generateConventionFiles`**（`src/agents/convention-files.ts`，纯确定性、无 LLM）。基于项目状态（architecture.md 技术栈段、检测到的 skills、constraintsPath、`.ai/project_context.md`）覆盖生成 `AGENTS.md`（单一事实来源）、`CLAUDE.md` / `CODEBUDDY.md`（薄壳，强引用 `@AGENTS.md`）、`README.md`（覆盖 create 的 stub）。每次 init 重跑即重新派生，天然防漂移；`opc-agent init --docs-only` 仅重跑本阶段、跳过昂贵 RAG 重摄取（见 §7.5）。

**重摄取变体（`ingestFiles` 可选参数）**：
- `onlyFiles`（CI 增量，见 CIOperatorAgent.reingestOne）：只处理集合内文件，先 `deleteByFile` 清该文件旧 chunk 再摄取（newChunk 每次新 UUID，upsert 不覆盖——不清会重复追加）。
- `reuseStore`（verify 重试）：**清空前**构建复用缓存（符号级 function/class → summary/tags；文件级 filePath → summary），避免重试重复燃烧 tokens。

**tokens 消耗特性**：静态解析（php-parser 容器 + 各语言 parser）零 token；LLM 只在三处介入——缺 docblock 符号的批量补摘要、文件级 fallback 摘要、上下文合成与 verify 判定。docblock 覆盖率越高，摄取越便宜（见 §6.2 的 docblock 收敛与 verify-docblocks 自检）。

### 2.2 注释自愈闭环（docblock-pipeline）

**背景**：注释规范（§6.6）要求覆盖率 100% + method/function 摘要必中文。手工修复违规（或依赖 PR 审核兜底）在存量项目上成本高——生成与质检都是零 token 静态工具，违规修复应当自动化。`scripts/docblock-pipeline.ts` 编排自愈闭环：

```
每轮循环（MAX_ITER=5）:
  1. static-analysis.ts 生成（零 LLM，确定性）
  2. php-cs-fixer fix（零 LLM，格式合规：@tag 排序/对齐/@return void 禁令/缩进）
     —— 先在静态工具层矫正注释合规性，LLM 只处理内容和语种
  3. static-analysis.ts 重跑（step2 可能改了源码）
  4. checkDocblocks 自检（零 LLM，src/parsers/docblock-check.ts 与 verify-docblocks 共用）
  5. 违规 = 0 → 成功退出
  6. LLM 修复（每文件一次调用）:
     - [生成] docblock 为空 → 按源码片段生成中文摘要
     - [翻译] 摘要非中文 → 翻译摘要首句，@tag 由写回层从源码原样保留（不经 LLM）
  7. docblock-writer 写回源码 → 回到 1
```

**关键部件**：
- `src/parsers/docblock-check.ts`：检查逻辑（覆盖率 + 中文判定含假名排除，§6.7）——CLI（verify-docblocks）与 pipeline 共用，单一实现。
- `src/parsers/docblock-writer.ts`：写回层（零 LLM 纯字符串）——PHP 定位 docblock 整块（`/*` 行到结尾行）重建摘要、@tag 及跨行续行原样保留；无紧贴 docblock 时先尝试**注释区合并重建**（docblock 与 `// @dataProvider` 等独立注释行被隔开的布局 → 合并为紧贴方法的单一 docblock，@tag 全保留，见 §2.3），再退化插入单行；shell 替换注释块首条内容行 / 插入 `#` 行。
- `InitializerAgent.fixDocblocks()`：LLM 修复入口（public），组合 prompt（生成+翻译混合任务），返回符号名 → 新摘要。
- 写回按 startLine 降序，避免行号偏移；每轮 LLM 只处理违规符号（零多余调用）。

**退出条件**：违规 = 0（成功）或 5 轮未清（报错 exit 1，防 LLM 修复不收敛死循环）。用法：`npx tsx scripts/docblock-pipeline.ts <projectPath>`。

**与 verify 的关系**：`verify-docblocks.ts` 是纯检查 CLI（可单独用于 CI 门禁，`--json` 模式供程序消费）；pipeline 内联同一检查逻辑并驱动修复——检查与修复分离，静态与 LLM 分层。

### 2.3 PHPUnit 测试注释约定（@tag 紧贴方法）

**背景**（真实事故，2026-08-11）：`ValidatorTest::testInvalidPhoneFails` 的 `@dataProvider` 注释块与方法之间隔了一行独立注释，PHPUnit 未识别数据提供器——PHPUnit 通过反射（`ReflectionMethod::getDocComment()`）读取**紧贴方法上方**的 docblock，docblock 与方法之间出现任何其他注释行即返回 null，`@dataProvider` 失效。

**静态分析盲区**：`scripts/php-parse.php` 用 nikic/php-parser 的 `getDocComment()` 提取 docblock——它是宽松语义（收集节点前紧邻的全部注释，取第一个 docblock 格式者），即使中间隔着 `//` 注释行也能取到。因此「docblock 与 @dataProvider 隔开」的布局在 static-analysis.json 中 docblock 非空且中文时**不报违规**，自检发现不了，只有跑 PHPUnit 才暴露。修复此类布局只能靠写回层的合并重建（或人工）。

**约定（修复测试注释时不可违反）**：
1. `@dataProvider` / `@depends` 等测试语义 @tag 必须与摘要位于**同一个 docblock 内**，且该 docblock **紧贴方法**（之间不得插入任何独立注释行，空行允许）。
2. 独立注释行（`// 说明`）只能写在 docblock **上方**；写在 docblock 与方法之间即破坏紧贴。
3. 修复测试方法注释时，若发现 docblock 与 @tag 被隔开，应**合并**两段注释（把 @tag 并入 docblock 且紧贴方法），而不是各自保留。

**写回层实现**（§2.2 的合并重建路径）：`writePhpDocblock` 在定位不到紧贴 docblock 时，向上收集连续注释区（`collectCommentRegion`，注释行之间允许空行），若区内含 `@` 标签行（docblock 内或 `//`/`#` 独立行）则重建为紧贴方法的单一 docblock——摘要首句 + 全部 @tag 原样保留（含跨行续行）；区内无 @ 标签 → 维持跳过防御（不擅自动普通说明注释）。元验证：注入「英文 docblock + `// @dataProvider` 隔开」与「仅 `// @dataProvider`」两类布局到目标项目，pipeline 均在第 2 轮自动修成紧贴 docblock。

## 3. 项目文件结构
推荐采用标准的 Node.js 工程结构，明确区分 Agent、工具和核心逻辑。
```text
one-person-agent-sdk/
├── bin/
│   └── cli.js                  # CLI 入口文件
├── src/
│   ├── core/                   # 核心编排逻辑
│   │   ├── orchestrator.ts     # 主控逻辑：状态机、DAG解析、Agent调度
│   │   ├── state-manager.ts    # 任务状态与数据库管理
│   │   ├── dag-parser.ts       # 依赖关系解析器
│   │   └── skill-manager.ts    # Skill 包加载与标准结构定义解析
│   │
│   ├── agents/                 # Agent 定义区 (子模块)
│   │   ├── base.agent.ts       # Agent 基类 (封装 SDK 初始化)
│   │   ├── initializer.agent.ts# InitializerAgent 实现 (结构校准/摄取/自验)
│   │   ├── planner.agent.ts    # PlannerAgent 实现
│   │   ├── developer.agent.ts  # DeveloperAgent 实现
│   │   ├── reviewer.agent.ts   # ReviewerAgent 实现
│   │   └── ci-operator.agent.ts# CIOperatorAgent 实现
│   │
│   ├── tools/                  # 工具定义区
│   │   ├── file.tool.ts        # 文件读写工具
│   │   ├── file-scanner.tool.ts# 项目文件树扫描 (InitializerAgent 结构校准)
│   │   ├── git.tool.ts         # Git 操作工具
│   │   ├── terminal.tool.ts    # Shell/测试执行工具
│   │   ├── docker.tool.ts      # Docker 操作工具
│   │   └── rag.tool.ts         # RAG 检索与更新工具
│   │
│   ├── prompts/                # Prompt 模板管理
│   │   ├── initializer.prompts.ts # Skill 驱动摘要提示模板
│   │   ├── planner.prompts.ts
│   │   ├── developer.prompts.ts
│   │   └── system.prompts.ts
│   │
│   ├── memory/                 # 知识库与存储
│   │   ├── rag-store.ts        # RAGStore：文件式知识索引（关键词检索，无向量；InitializerAgent 写入，各 Agent 检索）
│   │   └── project-summary.json# 项目级摘要缓存
│   │
│   └── utils/                  # 通用工具函数
│       ├── logger.ts
│       └── cost-estimator.ts
│
├── package.json
├── tsconfig.json
└── README.md
```
## 4. `.ai/` 的项目边界与产物目录结构

`.ai/` 是当前项目根目录下的项目级状态目录，不是全局 Agent 目录。agent 仓库自身的 `.ai/` 只描述 agent 项目；CLI 指向目标项目后，必须使用目标项目自己的 `.ai/`，两者互不共享。项目级 skill 实体位于目标项目的 `.claude/skills/`，`.ai/skills.json` 仅作为查找清单。

初始化的全部产物与运行期状态存放在**目标项目根目录**的 `.ai/` 下，角色类似 `.git/` 的项目元数据目录，由各 Agent 与 `Orchestrator` 读写：
```text
<target-project>/
├── .claude/skills/            # 可选：项目自带技能（Claude 规范 SKILL.md，Claude Code 原生发现）
└── .ai/
    ├── skills.json            # 技能引用清单（manifest）：skillDirs 指向真实技能定义目录
    ├── project.json           # 项目配置（结构映射 / 约定 / ragVersion）
    ├── project_context.md     # 项目上下文摘要（Planner 的"导游图"）
    ├── rag/                   # RAG 索引：index.json 记录 + chunks/ 分块全文
    └── pipelines/             # 流水线状态：<pipelineId>.json（崩溃可续跑）
```
| 路径 | 创建者 | 读写方 | 说明 | Git 策略 |
| :--- | :--- | :--- | :--- | :--- |
| `.claude/skills/` | 用户 / 项目维护 | `SkillManager`、Claude Code | 项目自带技能（`<id>/SKILL.md`），按 Claude skills 规范定义，可被 Claude Code 原生发现 | 提交 |
| `.ai/skills.json` | 用户维护 | `SkillManager` | 技能引用清单，`skillDirs` 把技能查找指向真实定义目录（绝对路径 / `~` / 相对项目根），无需在 `.ai/skills/` 建副本 | 提交 |
| `project.json` | `InitializerAgent`（init 时生成） | 各 Agent 读取 | 含 `structureMap`（标准→实际路径映射）、`customConventions`（差异记录）、`skillIds`（并列技能全集，无主次）、`ragVersion` 等字段 | 忽略 |
| `project_context.md` | `InitializerAgent` | `PlannerAgent` | 项目摘要"导游图"，标注与 Skill 规范的偏差（如 DTO 实际放在 `/src/Dto` 而非建议的 `/src/Response`） | 忽略 |
| `rag/` | `InitializerAgent` 全量建立；`CIOperatorAgent` 增量更新 | `PlannerAgent` / `DeveloperAgent` 检索 | 轻量索引 + 分块全文，均落盘；格式为私有 schema，需跨平台迁移时用 `exportJSONL()` 导出通用 `{id, text, metadata}` 语料 | 忽略 |
| `pipelines/` | `Orchestrator` | `Orchestrator` | 每条 CLI 运行一个 `<pipelineId>.json`（pipelineId 区分并发实例）；多 CLI 可并发处理不同需求；`dev`/`ci` 续跑最近更新的活跃流水线；支持中断恢复 | 忽略 |

**技能格式与查找**：技能遵循 Claude skills 规范——目录 `<id>/SKILL.md`，frontmatter（`name`、`description` + 流水线扩展字段 `structureRules` / `fileRolePrompts` / `ingestPriority`）+ 正文即约定。查找顺序：manifest `skillDirs` → `<project>/.claude/skills` → `<project>/.ai/skills`（旧副本位置，兼容）→ `~/.claude/skills` → `~/.opc-agent/skills`（旧位置，兼容）；旧 `.json` 格式仍可读取。全局用户技能位于 `~/.claude/skills/`（Claude Code 原生位置）。

**多技能并列（无主次）**：`--skill <id1,id2>` 可引用多个技能，`InitializerAgent` 加载全部后由 `SkillManager.mergeSkills()` 合并——结构规则 / 角色提示按键合并（重复键由**后声明者覆盖**，确定性规则而非优先级），约定与摄取优先级去重并保持声明顺序；摄取时每个 chunk 的 `skillId` 元数据记录其角色提示的**出处技能**（provenance）。合并后的技能全集写入 `.ai/project.json` 的 `skillIds` 字段（`activeSkillId` 保留为兼容别名）。目标项目相关的全部状态都写在项目内——状态随项目走，克隆或换机后上下文与流水线状态仍然可用。

## 5. 关键设计决策说明
1.  **RAG 知识库的定位**：
    *   RAG 被设计为**索引层**。Planner 和 Developer 优先使用 RAG 定位代码位置，但必须配合 `ReadFile` 工具获取最新代码进行决策，避免“知识幻觉”。
    *   知识库由 `InitializerAgent` 在项目接入时**全量建立**（向量携带 Skill 上下文标签），之后由 `CIOperatorAgent` 在每次合并后**增量维护**，形成“初始全量 + 日常增量”的双阶段构建闭环。
2.  **状态管理**：
    *   Agent 本身不保存任务状态。所有任务状态（TODO, DOING, DONE）存储在外部（如 JSON 文件或 SQLite），由 `Orchestrator` 读取并决定下一步操作。这保证了系统崩溃后的可恢复性。
3.  **并行策略**：
    *   `DeveloperAgent` 虽然逻辑上是独立的，但在文件系统层面通过 `Feature Branch` 隔离，确保并行写操作不会冲突。只有通过 `ReviewerAgent` 合并后的代码才会进入主分支。
4.  **Skill-Driven Parsing（技能驱动解析）**：
    *   RAG 建立不是“盲目的扫描”，而是基于 Skill 的先验知识解读代码：读取一个 PHP 文件时，先依据规范判定其角色（Route / Entity / Action），再按角色提示要求 LLM 摘要。
    *   *价值*：对遵循 Skill 规范的项目，Agent 只需**确认**而非**猜测**，初始化快速且准确；摘要质量与向量检索召回率显著提升。
    *   *扩展性*：未来接手“脏乱”项目时，仅需扩展 `calibrateStructure` 的模糊匹配与差异检测逻辑，核心的 Skill 驱动摄取逻辑依然有效。
5.  **初始化产物即”项目心智模型”**：
    *   `.ai/project.json` 在代码层面明确告知后续 Agent：”这个项目是谁、长什么样、遵循什么规则”（含 `structureMap` 标准→实际路径映射与 `customConventions` 差异记录）。
    *   这是自动化维护的基础：规划、开发、审查、运维各 Agent 均以它作为理解项目的起点。
6.  **阶段编排语义（需求列表 → 逐需求并行 → 统一 CI）**：
    *   **Plan 处理一批需求**：`PlannerAgent` 从需求文档识别所有独立需求，为每个编写技术规格——**一个需求 = 一个开发单元**，DAG 表达需求间依赖。**id 归需求输入所有**：每条需求须在输入中自带 `[id]` 标记（slug，如 `[user-register]`；`##` 标题 / 编号列表 / 段落首行皆可），未携带则 CLI 报错退出并打印格式约定——id 是状态追踪与依赖引用的键；Planner 只透传，`normalizeRequirementIds()` 保留确定性规整作容错（重复→追加 `-2` 后缀；非法字符清洗；缺失→抛错），依赖引用随映射修正，悬空与自依赖丢弃。任务 id = 需求 id，`status` 按需求 id 展示。
    *   **Dev 逐需求并行**：编排器为每个需求启动一个 `DeveloperAgent`（独立 feature branch），无依赖的需求并行开发——并行度来自需求列表本身，而非把单个需求再拆成子任务。
    *   **CI 统一执行一次**：所有需求的 PR 全部通过审查并合并后，才执行 Docker 构建 + 集成测试 + 回归测试，不对单个需求重复 CI。
7.  **多需求批次并发与流水线 ID**：
    *   一个 CLI 实例处理一个需求批次；多批需求由多个 CLI **并发**处理。`pipelineId` 的意义正是区分这些并发实例——`.ai` 目录对应当前项目，无需 id 区分项目；单条活跃流水线时 id 也无用武之地。
    *   每次带需求的 `create` / `init` 创建独立流水线，互不覆盖（create 的纯 scaffold 段不落流水线）；断点恢复（`dev` / `ci`）作用于最近更新的活跃流水线；并发初始化由 `.init.lock` 互斥保护。

## 6. 设计分歧记录

本章记录在项目演进中**被明确讨论并否决/搁置的方案**，说明否决原因与边界条件，避免未来重复讨论。

### 6.1 private 符号不在 RAG 中索引

**背景**：`static-analysis.json` 收录全部符号（含 private），RAG 最初全量摄入。private 方法如 `decryptMsg`、`sha1Sign` 是类内部辅助——语言语义保证不可被外部文件引用，Plan/Dev RAG 查询时检索它们没有工程价值，只会增加噪音占比。

**被否决方案**：跨文件引用追踪（call graph）——通过 AST 解析所有符号引用并建立调用图，只保留有跨文件引用的符号。

**否决原因**：PHP 的动态特性使准确跨文件引用追踪极难。DI 容器自动构造（`new PayController($this->payRepo)` 未出现类名字符串）、类型化属性调用（`$this->payRepo->create()` 无法静态确定类型）、Slim 路由字符串（`Controller::class . ':method'`）三个模式在该项目全部出现。正则级检测仅命中 12%（44/357），误删 88% 的真实引用——假阴性率使过滤器比不过滤更危险。准确的追踪需要 PHPStan 级别的类型推断引擎，远超项目轻量符号提取的定位。

**最终选择**：利用 PHP 语言级语义——`private` 是语言承诺的不可外部访问。`RAGChunk.symbols` 增加可选 `visibility` 字段，初始化时填入，搜索时 `visibility === "private"` 的 chunk 不参与检索。成本：1 字段 + 1 过滤行，零依赖，零假阴性。

### 6.2 docblock vs summary 字段收敛

**背景**：static-analysis.json 的 `docblock`（源码注释确定性提取）和 `summary`（LLM 推断兜底）承载同一语义"⼀句话摘要"，仅来源不同。扩展出 apply-summaries 写回、merge 保留等附加逻辑。

**被否决方案**：永久双字段——docblock 为主、summary 兜底。

**否决原因**：注释规范强制 + PR 审核把关 + apply-summaries 已将存量摘要写回源码后，`summary` 不再有新增源。双字段造成的 split-brain（消费端 `docblock || summary`、merge 保留逻辑、两个写入口）的维护成本超过迁移期过度安全的价值。

**当前状态**：`summary` 字段与合并逻辑**保留**（兼容存量 JSON 与极端情况），但不推荐 backfill 新增。终局方向：注释规范固化后 `docblock` 覆盖率达 100%，`summary` 字段废弃。见 `docs/04-RAG.md` §7.2。

### 6.3 apply-summaries 注释风格按文件类型决定

**背景**：apply-summaries.ts 最初按符号 `kind` 区分注释风格（kind=script → `#`，其余 → PHPDoc），导致 shell 函数（kind=function, language=shell）被写成 `/** */` 形态，bash 将 `/**` 当 glob/命令执行。

**被否决方案**：按符号 kind 或 language 字段区分。

**否决原因**：符号 kind 与文件类型是正交维度——`.sh` 文件中的函数 symbol.kind 仍然是 `function`，`script` kind 只属于 shell 脚本的脚本级符号。按 kind 分支无法覆盖 shell 函数。

**最终选择**：`commentFor()` 以 `filePath.endsWith(".sh")` 为唯一判断条件——`.sh` → `#`，其他 → `/** */`，不依赖 symbol 字段。

### 6.4 静态分析 merge 身份键不含 startLine

**背景**：static-analysis.ts 重跑时将旧 `summary` 按符号身份合并到新结果。最初使用 `kind + startLine + function/class` 三元组。

**被否决方案**：含 startLine 的身份键。

**否决原因**：apply-summaries 在源码中插入注释行后，所有后续符号的 startLine 全局偏移（+1 或更多），按 (kind, startLine, name) 查找旧 summary 全部错位 miss。以 UserRepository 为例：`__construct` 注释插入后保留位偏移，后续 4 个符号的 summary 全部丢失，全局只剩 6 个保留。

**最终选择**：身份键为 `kind:function/class` 二元组（同文件内 kind+名字已足够唯一）。代价：同名函数在同一个文件内被定义两次（极端罕见，本项目不存在）会被错误合并——此边界在注释中记录即可。

### 6.5 php-parser 容器 stdout 累积 Buffer 而非逐 chunk 解码

**背景**：`parsePhpFiles` 最初对每个 `data` chunk 单独 `d.toString("utf-8")`。

**被否决方案**：逐 chunk 解码后拼接。

**否决原因**：UTF-8 多字节字符横跨 Buffer 边界时被切断成 U+FFFD——`构造器` 的 `构`（0xE69E84）前两字节在一个 chunk、后一字节在下个 chunk → 解码器补 0xFFFD → 输出 `构���器`。文件列表顺序固定 → 切分边界固定 → 每次在 PayRepository::__construct 的 docblock 复现（单个文件恰好不触发）。

**最终选择**：累积原始 `Buffer[]`，`close` 时一次 `Buffer.concat` 后 `toString("utf-8")`——完整字节流解码，零数据损坏。代价：MAX_OUTPUT 长度检查从字符串 length 变为字节累计。

### 6.6 注释语言策略：中文摘要 + 英文 @tag

**背景**：RAG 召回主要依赖 `summary`（docblock 首句）作为 CJK 语义载体。`tokenize()` 对中文做 bigram 切分、对英文按空白/驼峰分词——中文查询（"支付回调验签" → `支付|付回|回调|验签`）只能命中中文文本。英文摘要对中文查询完全不可见（召回 0 分淘汰）。

**被否决方案**：
- 全量中文化：类级 docblock 中文化收益低（架构文档非主要召回入口），改动面大。
- 英文 + 术语对照表：需要在 `extractTags()` 维护中英同义词映射表，表是运行时依赖且需持续维护——漏一个术语漏一片召回，成本大于收益。

**最终选择**：语言分离——**方法级摘要（docblock 首句）中文**、@tag（@param/@return/@throws 描述）英文、类级 docblock 可保留英文。已全量转换存量（117 个 PHP 方法 + 11 个 shell 函数），路由前缀降级为 `路由: X` 次级行（路由 bigram 是路径碎片，不得占摘要首句）。

**固化**：slimframework-4 SKILL.md 注释规范段（生成侧）+ reviewer.prompts.ts 审查维度（审核侧）+ php-cs-fixer 静态校验（格式侧）。

### 6.7 CJK 摘要检测的语种歧义：Unicode 统一表意文字无法区分中日文

**背景**：把"摘要必须中文"固化为自检（`scripts/verify-docblocks.ts`）时，需要字符级判定。`[一-鿿]`（U+4E00–U+9FFF）是 **CJK 统一表意文字（CJK Unified Ideographs）** 区——中日韩汉字共享同一码位（这正是"统一"的含义）。实测 12 种语系样本：

| 语系 | 命中 `[一-鿿]` | 误判为中文？ |
|---|---|---|
| 中文 | ✓ | — |
| 日语（汉字/假名/混合） | ✓ | **必命中**（日文书写规范必混汉字） |
| 韩语谚文、阿拉伯语、俄语、泰语、越南语、希伯来语、英语 | ✗ | 否（字符区完全不同） |

结论：**只要注释是日文就必被误判为中文**，且码位级算法不可能区分纯汉字日文（如「検査完了」）与中文——这是 Unicode 设计的根本限制，不是检测缺陷。

**被否决方案**：
- LLM 语言判定：违背静态分析零 token 原则，自检不可依赖模型。
- 日文汉字词黑名单（検査/確認/完了…）：词典法有漏有误，且需持续维护，成本大于收益。

**最终选择**：**假名排除**——命中 CJK 后再检测平假名（U+3040–309F）/片假名（U+30A0–30FF），含则判日文。现代日语正文几乎必含假名，可拦截 ~99% 日文注释；纯汉字日文作为**已知局限**写入文档。**目前自检按中文执行**（`docblock-check.ts` 的 `isChinese()` 默认中文判定，供 verify-docblocks 与自愈闭环共用，见 §2.2）。

**未来项（TODO）**：全局设置区分项目语种——`project-config` 增加全局语种配置（如 `language: "zh" | "ja" | ...`），`verify-docblocks.ts` 的语言判定按项目语种切换；中文为默认值，未配置时维持现状。

## 7. 目标项目文档体系（documents/）

**总则**：目标项目的所有文档（架构、设计、契约、说明）一律置于项目根 `documents/` 目录；**唯一例外是根目录 `README.md`**——只描述项目定位与使用说明，保持简洁（面向访客的简介，深水区经它索引到 documents/）。

### 7.1 文档清单与职责边界

每份文档只回答一个问题，跨领域内容先定归属再决定是否拆分——职责边界防重叠、防漂移：

| 文档 | 路径 | 回答的问题（职责） | 不负责 |
|---|---|---|---|
| 文档地图 | `documents/README.md` | 文档有哪些、每份一句话职责、更新规范 | 任何实质内容 |
| 技术架构文档 | `documents/architecture.md` | 用什么、怎么搭：技术栈、设计模式（MVVM 等）、服务器拓扑、前后端架构模式——**与业务逻辑无关** | 业务规则、字段语义 |
| API 文档 | `documents/api/`（按模块拆分） | 前后端契约：路径/方法/请求/响应/错误码，版本化 | 内部实现细节 |
| 数据模型文档 | `documents/data-model.md` | 存储契约：实体关系（ER）、表/集合结构、字段语义与约束、索引 | 行为与流程 |
| 业务逻辑文档 | `documents/business/`（按模块拆分） | 业务怎么运转：模块组织、基本思路、业务流程；**时序复杂的模块附时序图（mermaid）** | 技术实现细节 |
| 架构决策记录 | `documents/adr/adr-<NNN>-<slug>.md` | **为什么这么定**：决策背景、备选方案、最终选择、后果 | 现状描述（归 architecture） |
| 部署与运维文档 | `documents/deployment.md` | 怎么跑起来、怎么运维：环境要求、安装配置、CI/CD、日志备份 | 设计理由 |
| 开发规范 | `documents/development-guide.md` | 怎么写代码：代码风格、目录约定、Git 约定、测试要求（含注释规范 §6.6、测试注释约定 §2.3） | 使用说明 |
| 用户手册 | `documents/user-manual.md` | 使用者怎么用：功能操作、常见问题 | 开发细节 |

**命名**：文件名英文 slug（`architecture.md`、`api.md`），标题用中文；模块拆分时同主题同目录（`business/order.md` 等）。

### 7.2 强制规则

1. README.md 是根目录唯一文档，其余一律入 `documents/`。
2. 时序图用 mermaid（可渲染、可 diff 评审）。
3. API 契约变更必须前后端同一次变更同步；契约版本化（v1 路径前缀），破坏性变更需在文档标注。
4. ADR 在**决策当下**记录（不可事后追补）；模板 `adr-template.md`：背景 → 备选方案 → 最终选择 → 后果 → 相关 ADR。编号 NNN 递增不重排。
5. ARCH/DESIGN 阶段文档生成顺序：architecture → data-model → api → business → adr（伴随决策即时记录）→ deployment → development-guide → user-manual → README。
6. 校验：documents/README.md 地图条目与物理文件一一对应——新增文档必须同步地图（防文档漂移）。

### 7.3 默认不建（排除项）

- **CHANGELOG**：git log 承担；如确需对外发布记录，放根目录（不进 documents）。
- **测试用例文档**：并入 development-guide 的测试策略一节——用例本身即文档，独立编写必然失真。
- **安全/合规文档**：项目涉及支付、隐私等场景时按需扩展，不在默认清单。

### 7.4 通用模板与 skill 演进

- 文档体系通用模板位于 `templates/`（`templates/README.md` 根 README stub、`templates/AGENTS.md` 约定文件骨架、`templates/documents/` 体系文档，占位符 `{{...}}` 与 🚧 骨架章节统一风格）。**`create` 直接 `cpSync` 整个 `templates/` 到目标项目根**，产出"作者就绪态"；`init` 再基于项目状态派生真实内容覆盖 `AGENTS.md` / `README.md`（见 §7.5）。
- **技能不再在 create 时 symlink 或复制**：`templates/` 不含技能；技能由 `init` 依据 `documents/architecture.md` 的「技能声明」段（或技术栈关键词）自动判别，经 `.ai/skills.json` manifest / 默认搜索链解析（见 `src/core/skill-manager.ts`）。
- **TODO（结构定型后）**：经多个项目验证模板结构稳定后，将 `templates/documents/` 升级为 Skill（SKILL.md + 结构规则 + 填充规范），替代模板复制——暂以模板为准。

### 7.5 CreatorAgent / InitializerAgent 创建阶段的文档约定

`templates/` 是目标项目文档的模板来源，不是 opc-agent 自身的说明文档。

**`create`（CreatorAgent，最小骨架，D3）**：`cpSync` 整个 `templates/` 到目标项目根 + 建空 `.ai/` + 写最小 `.gitignore`。**不做技术栈决策、不生成代码脚手架、不装载/链接技能、不做交互式拷问**。产物：

```text
<target-project>/
├── README.md                 # templates/README.md 复制（stub，含 {{项目名}} 占位）
├── AGENTS.md                 # templates/AGENTS.md 复制（骨架占位；init 覆盖）
├── documents/                # templates/documents/ 全量复制（🚧 骨架）
│   ├── architecture.md       # 含「技能声明」段（init 自动判别技能的依据）
│   ├── business/README.md
│   └── ...
└── .ai/                      # 空就绪态（init 填充）
```

**`init`（InitializerAgent，状态派生，D1/D2/D4）**：扫描项目后，在 RAG + `.ai/project.json` + `project_context.md` 之外，**额外派生约定文件**（阶段 6，`generateConventionFiles`）：

```text
<target-project>/
├── AGENTS.md        # 单一事实来源：技术栈 / 目录结构与 RAG 用法 / 已检测技能 / 文档地图 / 硬性约束
├── CLAUDE.md        # 薄壳，强引用 @AGENTS.md（Claude Code 专属：验证命令等）
├── CODEBUDDY.md     # 薄壳，强引用 @AGENTS.md（CodeBuddy 专属：称呼"机哥"等）
└── README.md        # 覆盖 create 的 stub：电梯演讲 + 技术栈 + 快速开始 + 指向 documents/
```

文件职责边界如下：

| 文件 | 来源 / 创建者 | 内容边界 |
|---|---|---|
| `<target-project>/README.md` | `templates/README.md` → `init` 覆盖 | 项目定位、文档入口、快速开始；面向使用者和维护者 |
| `<target-project>/documents/README.md` | `templates/documents/README.md` / `create` | 文档地图、文档新增与迁移规则；不承载具体架构内容 |
| `<target-project>/documents/architecture.md` | `templates/documents/architecture.md` / `create` | 技术形态骨架，**含「技能声明」段**（init 自动判别依据） |
| `<target-project>/AGENTS.md` | `templates/AGENTS.md` → `init` 派生覆盖 | 通用工程规范单一事实来源（技术栈 / 结构 / 技能 / 约束） |
| `<target-project>/CLAUDE.md` | `init` 派生（薄壳） | 强引用 AGENTS.md；Claude Code 专属执行规则 |
| `<target-project>/CODEBUDDY.md` | `init` 派生（薄壳） | 强引用 AGENTS.md；CodeBuddy 专属交互约定 |

约定文件由 `init` **依据状态派生、覆盖写入**，每次 init（或 `init --docs-only`）重跑即重新生成，天然防漂移；`create` 只负责复制骨架占位，`init` 才填入真实内容。`create` 不写入任何技能、不猜测未确认的架构结论。

文档初始化不等于项目接入。`create` 完成后目标项目有可阅读的文档入口，但不生成 RAG、pipeline 状态或完整技术架构结论；`init` 在扫描项目后判别技能、建立 RAG，并派生 `AGENTS.md` 等约定文件。
