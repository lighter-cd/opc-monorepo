# RAG 系统设计方案

> 本文是 RAG 的**设计规格**。当前实现（`src/memory/rag-store.ts`）是一个**文件级
> 关键词索引**（CJK 二元组分词），**不是**向量数据库——索引 schema 见
> `src/memory/rag-store.ts` 的 `RAGChunk`（无 `text`/`embedding` 字段）。向量升级
> 出口是 `RAGStore.exportJSONL()`。本文案最初面向 PHP 项目，但摄取层现已支持多语言
> （PHP 走 `nikic/php-parser` 容器，其余走正则解析器）。


## 1. 核心理念
本方案旨在为 PHP 项目构建一个高效、低成本的 **RAG（检索增强生成）系统**，作为 AI 编程助手（如 Claude Code CLI）的“知识大脑”。
**核心策略：**
- **指针式 RAG**：向量数据库不存储冗长的源码，只存储代码的**摘要（描述）**和**精准的元数据（指针）**。AI 通过指针动态读取源码，极致压缩 Token 成本。
- **多层级知识库**：除了代码实现，还整合架构设计、运维部署、流程规范，构建全方位的项目认知。
- **多维索引**：利用 `namespace`、`class`、`function`、`model` 等元数据进行精准过滤，实现“语义检索”与“结构化查询”的完美结合。
---
## 2. 技术选型与第三方工具
| 类别 | 选型推荐 | 理由 |
| :--- | :--- | :--- |
| **底层解析** | **nikic/php-parser** (首选) | 纯 PHP 库，安装简单，提供完善的 AST 和类型化节点，能精确提取函数、类、行号及注释，是 PHP 生态的标准解析器。 |
| **向量数据库** | **Qdrant** (首选) 或 **pgvector** | **Qdrant**：Rust 编写，性能极致，元数据过滤能力极强，Docker 一键部署。<br>**pgvector**：若项目已用 PostgreSQL，则是最无缝的选择，无需引入新组件。 |
| **Embedding 模型** | **text-embedding-3-small** / **Cohere Embed v3** | 性价比高，速度快，适合代码与文本的向量化。 |
| **AI 模型** | **Claude 3.5 Haiku** (文档生成) <br> **Claude 3.5 Sonnet** (复杂推理) | 代码总结与文档生成可用低成本小模型；复杂重构与推理需用旗舰模型。 |
---
## 3. RAG 数据组织架构
### 3.1 分层组织
知识库分为四个层级，每层对应不同的 `type`，便于检索时过滤：
1.  **架构与设计 (`ARCH/DESIGN`)**：MVVM 模式、技术栈、模块划分、ADR（架构决策记录）。
2.  **实现细节 (`CODE/IMPL`)**：函数、方法、类的摘要与指针。**这是核心层。**
3.  **运维与部署 (`OPS/DEPLOY`)**：Docker Compose 服务说明、环境变量、启动流程。
4.  **流程与约定 (`PROCESS/CONVENTION`)**：Git 工作流、代码规范、PR 质检规则。
### 3.2 核心数据字段设计（Schema）
所有 RAG 记录（Chunk）遵循统一的通用结构，重点在于 `metadata` 的丰富度。
#### 通用结构
```json
{
  "id": "全局唯一ID",
  "type": "ARCH | CODE | OPS | PROCESS", 
  "text": "自然语言摘要或描述", // 注意：代码实现层通常只存摘要，不存源码
  "embedding": [0.12, ...], // 向量数据
  "metadata": { ... } // 多维度索引字段
}
```
#### 实现层 核心字段示例
这是代码 RAG 最关键的记录结构，实现了“指针”功能：
```json
{
  "id": "func_order_service_create",
  "type": "CODE", 
  "text": "Creates a new order. Validates request, calculates total, persists via Order model, and initiates payment.",
  "metadata": {
    // --- 基础定位 ---
    "filepath": "src/Service/Payment/OrderService.php",
    "namespace": "App\\Services\\Payment",
    "class": "OrderService",
    "function": "createOrder",
    "start_line": 42,
    "end_line": 58,
    
    // --- 上下文增强 ---
    "model_dependencies": ["App\\Models\\Order", "App\\Models\\Product"],
    "visibility": "public",
    "layer": "Service", // Controller / Service / Model / Repository
    "tags": ["payment", "order", "creation"]
  }
}
```
#### 架构层 字段示例
```json
{
  "id": "arch_mvvm_overview",
  "type": "ARCH",
  "text": "项目采用 MVVM 模式：Model 为数据层，ViewModel 为 Service 层，View 为 Blade。Controller 仅做薄壳。",
  "metadata": {
    "scope": "system", // system / module / file
    "tags": ["mvvm", "architecture"],
    "tech": ["laravel", "php"]
  }
}
```
---
## 4. 索引与检索策略
### 4.1 索引构建流程
1.  **扫描**：使用 `nikic/php-parser` 解析 PHP 源码，遍历 AST。
2.  **提取**：
    - 提取函数/类的签名、注释、起止行号。
    - 提取依赖的 Model 类（通过静态分析 `new Model()` 或类型提示）。
    - 生成简短的自然语言摘要（若无注释，由 AI 小模型生成）。
3.  **存储**：
    - 将摘要文本调用 Embedding API 生成向量。
    - 将 `向量` + `摘要` + `完整元数据` 存入 Qdrant/pgvector。
### 4.2 检索策略（向量+过滤）
查询时，采用**“先过滤，后召回”**或**“混合过滤”**策略：
1.  **意图识别**：分析用户查询涉及哪个层面（如涉及代码走 `CODE`，涉及启动走 `OPS`）。
2.  **元数据过滤**：
    - 例如：`namespace = "App\\Services\\Payment" AND layer = "Service"`。
    - 这一步利用向量数据库的元数据索引功能，快速缩小范围。
3.  **向量检索**：在过滤后的集合中进行语义相似度搜索，获取 Top-K 结果。
4.  **上下文组装**：
    - AI 获取到 `filepath` 和 `line_range`。
    - 调用文件读取工具动态加载具体代码片段。
    - 同时注入相关的架构原则（如 `type="ARCH"` 的记录）作为约束。
---
## 5. 关键设计决策
- **为什么只用“指针”？**
  - 存储完整源码会极其昂贵且检索噪音大。指针模式让 AI 能在需要时精准获取代码，保证上下文窗口（Token）的高效利用。
  
- **原则如何映射？**
  - **无需逐个函数绑定**。原则存储在架构层（`ARCH`）。检索时，根据代码文件的路径或模块，动态拉取对应的原则描述，喂给 AI。例如，检索 `Controller` 文件时，自动附上“Controller 必须保持瘦小”的规则。
- **为什么需要向量数据库？**
  - 即使项目不大，向量数据库提供了现成的 **ANN（近似最近邻）搜索** 和 **高性能元数据过滤** 功能。自建基于 NumPy/FAISS 的方案难以同时兼顾这两者的效率与开发成本。
---
## 6. 总结
本方案通过 **`nikic/php-parser`** 进行深度解析，利用 **`Qdrant/pgvector`** 的强大过滤能力，构建了一个以**函数级指针**为核心、**多维度元数据**为索引、**分层知识**为背景的智能 RAG 系统。
它既保证了 AI 对代码细节的精准把控，又赋予了对架构和运维的全局理解，是构建下一代 PHP 项目智能助手的理想基础设施。

---
## 7. 静态分析产物 static-analysis.json（php-parse 输出）

> 注：§3.2 的 text/embedding/metadata 结构为早期草案；当前实现的 RAG 索引 schema 见 `src/memory/rag-store.ts`（RAGChunk v2：summary/symbols/lines/layer/tags，无 text/embedding）。

### 7.1 定位与生成

- **位置**：`<project>/.ai/rag/static-analysis.json`，与摘要索引 `index.json` 同目录。
- **职责**：符号级**确定性**静态分析（零 LLM、零幻觉），与 LLM/docblock 摘要**分离**——摘要层管"这文件是做什么的"，符号层管"这文件里有哪些符号、在哪几行"。两者通过 `filePath` 关联，后续可将摘要并入本文件。
- **生成**：`scripts/php-parse.php` 在 `php-parser:latest` 容器内批量执行（一次容器调用解析全部 PHP 文件，数百文件毫秒级）：
  ```
  docker run --rm -v <project根>:/workspace:ro -i php-parser:latest < files.txt
  ```
  `files.txt` 每行一个相对路径；入口封装见 `src/parsers/php-parser.ts` 的 `parsePhpFiles()`。

### 7.2 顶层结构

```json
{
  "src/app/Controller/AuthController.php": {
    "language": "php",
    "symbols": [ { … }, … ]
  },
  "unit_tests/bootstrap.php": { … }
}
```

- 顶层 key = **相对项目根的文件路径**；解析失败的文件缺席。
- `language`：`"php"`（php-parser 容器）或 `"shell"`（Node 侧正则，测试/工具脚本）。
- **生成**：`scripts/static-analysis.ts`（`npx tsx scripts/static-analysis.ts <projectPath>`）编排两类解析合并写入：
  - `*.php` → php-parser 容器批量解析（§7.1 的 docker 调用）。
  - 非 OPS 的 `*.sh`（`opsRole()` 为 null：测试目录内 + `scripts/`、`docker/` 之外的散落脚本）→ `src/parsers/shell-parser.ts` 正则解析，输出脚本级 + 函数级符号。
  - 运维脚本（`scripts/`、`docker/` 内）**不在此收录**——它们属于 OPS 层 `ops-analysis.json`，两文档互斥（§8.7）。
  - **docblock 唯一权威，全量重写**：runner 每次生成全新结果，不做旧结果合并、不读旧文件——迁移期字段 `summary` 及其备份/合并逻辑已随注释 100% 覆盖移除（§7.3），输出完全由源码确定性决定。
- **缺失摘要补齐（迁移期工具，已废弃）**：`scripts/backfill-summaries.ts`（`npx tsx scripts/backfill-summaries.ts <projectPath> [--dry-run]`）曾用于扫描 `docblock === ""` 的符号并按文件批量调 LLM 写回 `summary` 字段。注释规范强制 + PR 审核（§7.7）下 legacy 缺口由源码注释补齐，该工具不再用于新项目——且 summary 合并逻辑已删除，重跑会丢弃其产物。
- **摘要写回源码（迁移期工具，已废弃）**：`scripts/apply-summaries.ts`（`npx tsx scripts/apply-summaries.ts <projectPath> [--dry-run]`）曾把 backfill 的 summary **写回源码注释**，使重跑后 docblock 由源码注释决定。规范要求注释直接在源码里补齐（注释成为源码资产），该工具保留仅为 legacy 存量兼容。
  - 全流程闭环（历史）曾为：`backfill（summary 落 JSON）→ apply-summaries（写回源码）→ static-analysis 重跑（docblock 从源码提取）`；现直接 `补源码注释 → static-analysis 重跑`。

### 7.3 Symbol 字段

| 字段 | 类型 | 存在性 | 含义 | 示例 |
| :--- | :--- | :--- | :--- | :--- |
| `namespace` | string | 总是（可空串） | 文件声明的命名空间；无 namespace 声明的文件为 `""` | `App\Controller\Admin` |
| `class` | string | 类/接口/trait 节点与 method 节点 | 类节点为自身名；方法节点为所属类名；顶层函数**无此字段** | `OperationController` |
| `function` | string | method/function 节点 | 函数/方法名；类节点**无此字段** | `addAdminPhone` |
| `kind` | string（枚举） | 总是 | 节点类型，见 §7.4 | `method` |
| `visibility` | string（枚举） | 仅 method/function 节点 | 访问修饰符；类节点**无此字段**（无意义） | `private` |
| `static` | boolean | 总是 | 是否 static；仅 method 节点有意义，类节点/顶层函数/script 恒 `false` | `false` |
| `imports` | string[] | 总是（可空数组） | 文件级导入：`use` 声明（PHP）/ `source` 依赖（shell，如 `./helpers.sh`），去重 | `["App\Repository\UserRepository"]` |
| `endpoints` | string[] | 仅 `script` 节点（shell） | 检测到的端点调用，`METHOD /path` 形式（do_curl/curl 提取，去重排序）；尽力提取，变量路径如 `GET ${path}` 属正常 | `["POST /api/pay/create"]` |
| `startLine` | number | 总是 | 节点起始行（1-based） | `53` |
| `endLine` | number | 总是 | 节点结束行（1-based，含类体/方法体全程） | `78` |
| `docblock` | string | 总是（可空串） | PHPDoc **首句**（去 `/**` 外壳与 `@` 行，取第一段自然语言，按 `。！？.!?` 截断，超 120 字符截断）；无注释为 `""`——空串是"走 LLM 补摘要"的触发信号 | `验证手机号并写入白名单` |
| ~~`summary`~~ | string（可选） | **已移除**（2026-08-11） | 历史 LLM 推断摘要（`scripts/backfill-summaries.ts` 产物），随注释 100% 覆盖与 merge/备份逻辑一并删除——docblock 为唯一权威，重跑全量重写无旧结果合并 | ~~`创建支付订单并返回下单数据`~~ |

### 7.4 枚举字段取值罗列

**`kind`**（6 个取值；前 5 个为 AST 节点类型映射，`script` 为 shell 正则映射）：

| 取值 | 来源 | 语义 | 附带的 class/function |
| :--- | :--- | :--- | :--- |
| `class` | `Node\Stmt\Class_` | 类 | `class` = 自身名 |
| `interface` | `Node\Stmt\Interface_` | 接口 | `class` = 自身名 |
| `trait` | `Node\Stmt\Trait_` | trait | `class` = 自身名 |
| `method` | `Node\Stmt\ClassMethod` | 类内方法 | `class` = 所属类，`function` = 方法名 |
| `function` | `Node\Stmt\Function_` / shell `name() {` | 顶层函数（类外）/ shell 函数 | `function` = 函数名，**无** `class` |
| `script` | shell 脚本整体 | 脚本级符号：头部注释 docblock、source 依赖、端点清单（`language: "shell"` 时必有，每个脚本恰好一个） | **无** `class`/`function`，身份即顶层 key（filePath） |

**`visibility`**（仅 method/function 节点，3 个取值）：

| 取值 | 语义 |
| :--- | :--- |
| `public` | 无修饰符或 `public` |
| `protected` | `protected` |
| `private` | `private` |

**`language`**（2 个取值）：

| 取值 | 来源解析器 | 覆盖文件 |
| :--- | :--- | :--- |
| `php` | php-parser 容器（AST） | 全部 `*.php` |
| `shell` | shell-parser 正则（Node 侧，零容器） | 非 OPS 的 `*.sh`（测试/工具脚本） |

### 7.5 边界与特殊值

| 场景 | 值 |
| :--- | :--- |
| 匿名类 | `class` = `"(anonymous)"`（方法仍正常归属该名） |
| 无 namespace 声明的文件（如 `unit_tests/bootstrap.php`） | `namespace` = `""` |
| 无 use 声明的文件 | `imports` = `[]` |
| 无 PHPDoc 的符号 | `docblock` = `""`（摄取层据此走 LLM 批量补摘要） |
| 文件解析失败（语法错误/缺失） | 文件整体缺席 + 容器 stderr 记录 |
| bridge 输出 `kind` 非法/缺失 | Node 侧 `normalizeSymbol` 兜底为 `method` |
| shell 脚本无函数定义（顺序脚本） | 仅 `script` 符号（端点/source/docblock 全在此） |
| shell 脚本无 source/无端点 | `imports` / `endpoints` 为 `[]` |
| shell 脚本头部无注释块 | `docblock` = `""`（script 符号仍存在，走 LLM 补摘要） |
| do_curl/curl 用变量拼路径 | 端点按字面提取（如 `GET ${path}`），尽力而为 |
| docblock 为空 | 该符号无摘要——"补注释"触发信号（backfill 工具已废弃，按 §7.7 规范在源码补注释） |
| 符号身份改变（源码改行号/改名） | 无影响——docblock 从源码重新提取，输出完全由源码决定（无旧结果合并） |

### 7.6 与摘要索引的关联

- `index.json`（摘要层）与 `static-analysis.json`（符号层）**不互相嵌套**，以 `filePath` 为关联键：
  - 摘要层：`type: "CODE"` chunk，`symbols: {}`、`lines: {0,0}`，只有 filePath + role + summary + tags。
  - 符号层：确定性符号（行号、归属、枚举字段），无摘要。
- 合并消费示例：读 `static-analysis.json` 拿到符号清单与行号，读 `index.json` 对应 `filePath` 的 `summary` 得到文件级描述——两者拼装即可生成完整的"文件导览"。

> **`summary` 字段已移除（2026-08-11）**：在"注释规范强制 + PR 审核"前提下，源码 `docblock` 收敛为唯一权威（见 docs/agent_struct.md §6.2）。迁移期字段 `summary`（backfill 产物）与其 merge/备份逻辑已随注释 100% 覆盖一并删除——static-analysis.ts 重跑全量重写，输出完全由源码决定。`backfill-summaries.ts` / `apply-summaries.ts` 保留为 legacy 工具但不再用于新项目。符号级 `docblock` 首句即"一行摘要"，质量要求见 §7.7。

### 7.7 PHPDoc 规范与注释语言策略（RAG 召回依据）

**语言分离**：摘要（首句）**中文**、@tag 描述**英文**。

- `tokenize()` 对中文做 bigram 切分、对英文按空白/驼峰分词——**中文查询只能命中中文文本**。docblock 首句（中文）是符号字段（namespace/class/function 全 ASCII）之外的 CJK 语义载体，英文摘要对中文查询完全不可见（召回 0）。
- 路由前缀（如 `POST /api/admin/phones`）不得作为摘要首句：bigram 全是路径碎片，浪费语义空间。Controller docblock 中路由降为 `路由: X` 次级行。
- 类级 docblock 可保留英文（架构文档，非主要召回入口）；**方法级摘要必须中文**。

**PHPDoc 格式要求**（对齐 phpDocumentor/PSR-5，php-cs-fixer 静态校验）：

1. `/**` 开头 `*/` 结尾；摘要 + 无 @tag → 允许单行 `/** 摘要。 */`，有 @tag 必须多行
2. 摘要：首行一句话（行为+目的），中文句号结尾
3. @param：`@param Type $name 描述`（英文），Type 用标量短名
4. @return：有返回值必填；无返回值省略（禁止 `@return void`）
5. 排序：摘要 → 空行 → @param → @throws → @return（phpdoc_order）
6. 对齐：@param 类型/变量垂直对齐（phpdoc_align）
7. shell 脚本：`# 中文摘要。` 置于函数定义前一行；头部 banner 可保留英文

**工具链**：`.php-cs-fixer.dist.php`（docblock 规则）→ php-parser Docker 容器执行（`docker run --rm -v <src>:/workspace --entrypoint php php-parser:latest /app/vendor/bin/php-cs-fixer fix --config=/workspace/.php-cs-fixer.dist.php`）。格式清洗**禁止用 LLM**。生成后自检：`scripts/verify-docblocks.ts`（`npx tsx scripts/verify-docblocks.ts <projectPath> [--json]`，零 LLM，检查逻辑在 `src/parsers/docblock-check.ts`）——检查覆盖率 100%（docblock 非空）与 method/function 摘要必中文（假名排除，语种歧义见 docs/agent_struct.md §6.7；类级/脚本 banner 豁免）。

**自愈闭环**：`scripts/docblock-pipeline.ts`（`npx tsx scripts/docblock-pipeline.ts <projectPath>`）——静态生成 → php-cs-fixer 格式矫正 → 自检 → LLM 修复（[生成] 缺失摘要 / [翻译] 语种不符，@tag 由 `src/parsers/docblock-writer.ts` 从源码原样保留）→ 写回源码 → 重生成，循环至干净（≤5 轮）。静态步骤零 token；LLM 只处理违规符号，每文件一次调用。流程细节见 docs/agent_struct.md §2.2。

**PR 审核**：docblock 全覆盖（public/protected 方法、类、接口、trait）是硬性要求，ReviewerAgent 审查维度含注释完整性/质量/格式（见 `reviewer.prompts.ts`）；生成侧约束固化于 slimframework-4 SKILL.md 注释规范段。

---
## 8. 运维层规范 ops-analysis.json（OPS/DEPLOY）

> 四层知识中，CODE 层靠语言解析器（php-parser）做符号提取，OPS 层**没有语言解析器**，靠的是**目录/文件名约定**：约定的路径模式 → 解析方式 → 确定性提取（零 LLM、零幻觉）。实现见 `src/parsers/ops-parser.ts`，运行入口 `scripts/ops-analysis.ts`。

### 8.1 定位与生成

- **位置**：`<project>/.ai/rag/ops-analysis.json`，与符号分析 `static-analysis.json`、摘要索引 `index.json` 三文档并列。**职责分离**：`static-analysis.json` 管代码符号，`ops-analysis.json` 管运维部署——运行 `ops-analysis` 只写本文件，绝不并入符号分析。
- **生成**：`npx tsx scripts/ops-analysis.ts <projectPath> [--out <相对路径>]`，默认输出 `.ai/rag/ops-analysis.json`。递归扫描项目（跳过 `DEFAULT_EXCLUDES`：node_modules/vendor/.git/.ai 等），按 §8.2 路径模式分派，**匹配的文件才有条目**，其余文件缺席。
- **消费方**：plan 阶段检索 `type: "OPS"` 或按文件直接读本文件——"启动流程 / 环境变量 / 部署脚本"类需求不需要读源码。

### 8.2 目录/文件名约定表（分派依据）

| 路径模式（正则） | 文件示例 | role | 提取内容 |
| :--- | :--- | :--- | :--- |
| `docker-compose[^/]*\.ya?ml$` | `docker-compose.yml`、`docker-compose.dev.yml`、`docker-compose.prod.yml` | `docker_compose` | yaml 解析服务树（§8.4 compose） |
| `Dockerfile[^/]*$`（任意目录） | `docker/php/Dockerfile`、`Dockerfile.dev` | `docker_<父目录名>`（如 `docker_php`；根目录为 `docker`） | 多阶段 FROM / EXPOSE / ENV / ENTRYPOINT / CMD |
| `(\.env(\.[\w.-]+)?\|env\.[\w.-]+)$` | `.env`、`.env.dev`、`.env.example`、`env.test` | `docker_env` | 键清单（声明顺序） |
| `scripts/` 与 `docker/` 内的 `*.sh` | `scripts/deploy.sh`、`docker/php/entrypoint.sh`、`docker/mysql/seed.sh` | `deploy_script` | shebang / 函数名 / export 变量 |
| `docker/<svc>/**`（其余文件） | `docker/mysql/conf.d/charset.cnf`、`docker/mysql/init.sql`、`docker/nginx/default.conf` | `docker_<svc>` | 清单（bytes/lines，不深解析） |
| 其他 | — | — | 缺席（不属于 OPS 约定） |

**排除规则（优先级最高）**：路径段含 `test` 的目录（`API_tests/`、`unit_tests/`、`tests/`…）下的**任何文件**不属于 OPS 约定——它们是 **dev 期间的测试知识**，由摄取层归 CODE 层（`role: test_*`，见 §8.7）。同理，`scripts/`、`docker/` 之外散落的 `*.sh`（如根目录 `run_tests.sh`——测试执行入口）也不是运维脚本：分层判定以**目录语义**为准，而非文件类型。

要点：**约定即规范**——新项目只要遵守 `docker-compose*` / `Dockerfile*` / `.env*` / `env.*` / `scripts/`+`docker/` 内 `.sh` / `docker/<svc>/` 命名，OPS 分析即可直接生效，零配置。

### 8.3 顶层结构

```json
{
  "docker-compose.yml": { "kind": "compose", "services": { … } },
  "docker/php/Dockerfile": { "kind": "dockerfile", "froms": [ … ] },
  ".env": { "kind": "env", "keys": [ … ] },
  "scripts/deploy.sh": { "kind": "shell-script", "shebang": "#!/usr/bin/env bash", … },
  "docker/mysql/init.sql": { "kind": "config", "role": "docker_mysql", "bytes": 1234, "lines": 42 }
}
```

- 顶层 key = 相对项目根的文件路径（posix 风格），**升序排列**。
- 每个条目必有 `kind`（见 §8.5 枚举）。

### 8.4 各 kind 字段

**`compose`**（docker-compose 服务树）：

| 字段 | 类型 | 含义 |
| :--- | :--- | :--- |
| `services` | object | 服务名 → 服务定义（见下） |
| `namedVolumes` | string[] | 顶层命名 volumes 键名（如 `mysql_data`） |
| `namedNetworks` | string[] | 顶层 networks 键名（如 `lnmp`） |
| `parseError` | string（可选） | yaml 解析失败时的错误信息（此时 services 为空） |

服务定义保留 yaml 原始结构，只挑关键字段：`image`（string）、`build`（object/string，含 context/dockerfile/target/args）、`ports`、`volumes`（含 `${VAR:-default}` 字面量，不做展开）、`environment`（数组或对象形式原样保留）、`depends_on`（含 condition）、`restart`、`networks`。**ARGS 环境变量一律不展开**——`${PHP_VERSION:-8.2}` 保留字面量，默认值语义即文档。

**`dockerfile`**：

| 字段 | 类型 | 含义 |
| :--- | :--- | :--- |
| `role` | string | 约定 role（§8.2） |
| `froms` | object[] | 每个 FROM 阶段：`{ "image": "php:${PHP_VERSION}-fpm", "as": "builder" }`；ARG 不展开 |
| `expose` | number[] | EXPOSE 端口（去重；`9000/tcp` → `9000`） |
| `envs` | string[] | ENV 键名（声明顺序去重） |
| `entrypoint` / `cmd` | string（可选） | 指令原始内容（去掉行尾续行符） |

**`env`**：`keys` — string[]，键名声明顺序去重（忽略注释/空行/`export ` 前缀/非 `KEY=VALUE` 行）。

**`shell-script`**：`shebang`（首行 `#!`，可选）、`functions`（`name() {` 风格函数名）、`exports`（`export VAR` 变量名，声明顺序去重）。

**`config`**：`role`（`docker_<svc>`）、`bytes`、`lines`——只做清单定位，不深解析。

### 8.5 枚举字段取值罗列

**`kind`**（5 个取值）：

| 取值 | 语义 |
| :--- | :--- |
| `compose` | docker-compose 服务编排 |
| `dockerfile` | Dockerfile 构建定义 |
| `env` | 环境变量清单 |
| `shell-script` | shell 部署/运维脚本 |
| `config` | docker/<svc>/ 下配置文件（清单定位） |

**`role`**（约定生成，无固定枚举）：`docker_compose`、`docker_<svc>`（如 `docker_php`/`docker_nginx`/`docker_mysql`）、`docker_env`、`deploy_script`。组合模式：`docker_` 前缀 + 目录名。

**`ComposeFrom.as`**（多阶段阶段名）：`builder` / `production` / `test` / `dev` 等，由 Dockerfile 内容决定。

### 8.6 边界与特殊值

| 场景 | 值 |
| :--- | :--- |
| yaml 语法错误 | `kind: "compose"` + `parseError`，services 为空（文件仍收录，暴露问题） |
| `${VAR:-default}` ARG | 保留字面量，不展开（默认值本身即文档） |
| 无 shebang 的 .sh | `shebang` 字段缺席 |
| 无函数/无 export 的脚本 | `functions` / `exports` 为 `[]` |
| 根目录 Dockerfile | `role` = `docker`（无父目录名） |
| Dockerfile 单阶段 | `froms` 只有一个元素，无 `as` |
| 测试目录（段含 test）下的文件 | 整体缺席——dev 测试知识，归 CODE 层 `test_*` |
| `scripts/`、`docker/` 外的 `*.sh` | 整体缺席——测试/工具脚本非运维（如根目录 `run_tests.sh`） |
| 不在约定模式内的文件 | 整体缺席 |

### 8.7 与其余两文档的关联

- `static-analysis.json`（符号层，CODE）↔ `ops-analysis.json`（运维层，OPS）：**互补不重叠**——代码文件（PHP 源码 + 测试/工具脚本）进前者，docker/运维脚本/环境进后者。同一文件**不可能同时出现**：`scripts/`、`docker/` 内的 `.sh` 只在 `ops-analysis.json`；测试目录内与散落的 `.sh` 只在 `static-analysis.json`（`language: "shell"`）。
- `index.json`（摘要层，历史遗留）：OPS 文件的 file 级摘要仍由摄取层写入 index.json（role 见 §8.2），static-analysis/ops-analysis 提供结构化事实——以 `filePath` 关联，拼装即"导览"。
- **dev 测试知识的组织**：测试目录（`API_tests/`、`unit_tests/`、`tests/`…）下的文件归 CODE 层实现细节——**结构化落点是 `static-analysis.json`**（`language: "shell"`，脚本级符号含端点清单/依赖/头部注释），摘要层落点是 index.json（`role: test_<领域>`，如 `test_api`）。分层判定顺序：测试目录段 → OPS 约定模式 → CODE 层。
- 统一流程：**JSON 产物（static-analysis / ops-analysis）→ 整理进入向量数据库**——`index.json` 为早期摘要产物，三文档均为结构化的"落地 JSON"。
- 四层闭环：ARCH（synthesize facts）→ CODE（static-analysis + index，含测试实现）→ OPS（本文件）→ PROCESS（skills 规范层），供 plan 阶段按需过滤。
