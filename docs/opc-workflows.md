# OPC 能力 profile、Skills 与项目级安装

> 状态：**M1–M4 已完成；M5.1 / M5.2.1–M5.2.5 / M5.3 / M5.4 / M5.5 已完成**
> 目标：以 `opc-capabilities` 为能力注册表，以 `opc-maintenance` 为安装器，把“某类项目需要的 CLI/MCP/skills”按 profile 安装到 Agent 的项目级目录。  
> 首个目标：**Web/H5 + PHP 后端**。  
> `opc-workflows` bridge 插件 + hub 直接执行 flow：**暂缓**。

---

## 1. 结论

项目类型差异不应该通过新增 bridge 插件解决。  
更合适的边界：

| 组件 | 职责 |
| --- | --- |
| `opc-capabilities` | 能力注册表、项目 profile、项目检测、skills、只读 MCP/CLI |
| `opc-maintenance` | 安装/回滚/状态、项目级助手配置写入 |
| `agent-bridge` | `plugin` / `plugin_result` 传输 |
| `opc-hub` | 项目页展示推荐能力、触发安装 |
| Agent | 读取 skills，使用 MCP/CLI 完成项目操作 |
| CI | 发布、完整测试矩阵、凭据 |

`opc-workflows` 如果以后确实需要“紧急停止容器组”等运维按钮，再做很小的 bridge 插件；不做通用 flow 引擎。

---

## 2. 能力 profile

`opc-capabilities` 的 `manifest.json` 增加 `profiles`：

```json
{
  "profiles": {
    "web-h5-php": {
      "title": "Web/H5 + PHP backend",
      "capabilities": [
        "hard-constraints",
        "lnmp-docker",
        "lnmp-unittest",
        "backend-apitest",
        "backend-pagetest",
        "playwright-e2e"
      ],
      "frameworkCapabilities": {
        "thinkphp": ["thinkphp-8"],
        "slim": ["slimframework-4"]
      },
      "optionalCapabilities": ["cronbackup-docker"]
    }
  }
}
```

首个 profile：

- `web-h5-php`
- `php-backend`（纯 PHP 后端）

`cronbackup-docker` 可选，不默认安装。

---

## 3. 项目检测

新增只读 CLI：

```bash
opc-project-profile detect --project /path/to/project --format json
```

新增 MCP 工具：

```text
detect_project_profile
```

检测信号：

| 信号 | 推荐 |
| --- | --- |
| `composer.json` | PHP 后端 |
| `docker-compose.yml` / `compose.yml` | LNMP Docker |
| `think` / `app/controller` / `thinkphp/framework` | ThinkPHP 8 |
| `slim/slim` / `config/routes.php` | Slim 4 |
| `package.json` + vite/webpack/next/nuxt | H5/Web 前端 |
| `views/` / `templates/` | 页面测试 |
| API controller/routes | API 测试 |
| 前端 + Playwright 依赖 | E2E |
| `unit_tests` / PHPUnit 依赖 | 单元测试 |

项目覆盖：

```json
// <project>/.opc/capabilities.json
{
  "profile": "web-h5-php",
  "include": ["cronbackup-docker"],
  "exclude": ["backend-pagetest"],
  "locale": "zh-cn"
}
```

---

## 4. Skills 导入

从 `awesome_coding_skills` 引入：

- `hard-constraints`
- `lnmp-docker`
- `lnmp-unittest`
- `thinkphp-8`
- `slimframework-4`
- `backend-apitest`
- `backend-pagetest`
- `playwright-e2e`
- `cronbackup-docker`（可选）

目录：

```text
packages/opc-capabilities/skills/
  zh-cn/<id>/
  en/<id>/
```

manifest 使用 `locales` 表达同一 skill 的语言目录：

```json
{
  "id": "lnmp-docker",
  "kind": "skill",
  "path": "skills/zh-cn/lnmp-docker",
  "sha256": "<zh>",
  "locales": {
    "en": { "path": "skills/en/lnmp-docker", "sha256": "<en>" }
  }
}
```

授权：原仓库 GPL-2.0-only，版权方已确认 relicense 为 MIT；见 `skills/ATTRIBUTION.md` 与 `skills/LICENSE`。

M5 后续新增：

- 官方 PixiJS skill（MIT）；
- `awesome-gamedev-agent-skills` 的 9 个 Unity skill（Apache-2.0）；
- Anthropic `mcp-builder`（Apache-2.0）；
- OPC 原创的 `typescript-node`、`agent-web-app`、`claude-agent-sdk`、`agent-security`、`llm-gateway`、`rag-pipeline`（中英文）。

M5.5 新增：

- OPC 原创的 `c-sdl3-engine`、`c-sdl3-docker`、`c-sdl3-gpu`、`c-shader-pipeline`、`c-engine-testing`（中英文）；
- `mohitmishra786/low-level-dev-skills` 的 7 个 C 低层 skill（MIT）：`cmake`、`static-analysis`、`sanitizers`、`valgrind`、`custom-allocators`、`memory-safe-c-cpp`、`gdb`。

来源与 License 统一记录在 `packages/opc-capabilities/skills/ATTRIBUTION.md`。

---

## 5. 项目级安装

命令：

```bash
opc-maintain install \
  --pack <pack-dir|pack.tar.gz> \
  --ref dev \
  --scope project \
  --project /path/to/project \
  --profile web-h5-php \
  --locale zh-cn \
  --targets auto

# 或者使用检测结果精确安装（包含 ThinkPHP/Slim 框架技能）
opc-maintain install \
  --pack <pack> --ref dev \
  --scope project --project /path/to/project \
  --capabilities hard-constraints,lnmp-docker,lnmp-unittest,backend-apitest,backend-pagetest,playwright-e2e,thinkphp-8 \
  --locale zh-cn --targets auto
```

首批项目级目标：

| 助手 | 项目级 skill | 项目级 MCP |
| --- | --- | --- |
| opencode | `<project>/.opencode/skills` | `<project>/opencode.json` |
| CodeBuddy | `<project>/.codebuddy/skills` | `<project>/.mcp.json` |
| Claude Code | `<project>/.claude/skills` | `<project>/.mcp.json` |
| Codex | `<project>/.agents/skills` | `<project>/.codex/config.toml`（仅 trusted project） |
| DeepSeek Harness | 后置 | 后置 |

安装记录 `installed.json` 增加：

- `profile`
- `locale`
- 实际安装的能力路径（如 `skills/en/lnmp-docker`）

---

## 6. Hub 计划（M4）

项目页展示：

- 检测到的项目类型；
- 推荐 profile；
- 已安装/缺失能力；
- 安装/升级按钮；
- 语言选择。

Hub 只展示和触发安装，不执行项目动作。

---

## 7. 安全边界

- `opc-capabilities` 仍只读：skills + 只读 MCP/CLI；
- 项目检测只读文件，不写配置；
- 安装、写配置由 `opc-maintenance` 负责；
- 项目级配置解析失败不覆盖，只输出手动片段；
- 不提供任意 shell、项目执行器或发布凭据；
- 导入 skills 保留 MIT 授权与来源说明。

---

## 8. 实施状态

| 阶段 | 内容 | 状态 |
| --- | --- | --- |
| M1 | manifest profiles、project-profile CLI、MCP 工具、检测测试 | 已完成 |
| M2 | 中英文 skills 导入、MIT 授权、skill 校验 | 已完成 |
| M3 | profile/locale 安装、项目级 opencode/CodeBuddy/Claude/Codex | 已完成（DSH 后置） |
| M4 | Hub 项目页展示/安装 | 已完成（检测、推荐、安装、审批入口） |
| M5 | 微信小程序、PixiJS 小游戏、Unity、Node TS Agent Web | M5.1 已完成；其余计划中 |

---

## 9. M5 分步计划

M5 按下面顺序推进。每一步都遵循同一模式：

1. 定义 profile 与检测信号；
2. 导入或编写中英文 skills；
3. 增加 manifest profile / locale；
4. 加到 `project-profile` 检测与测试 fixture；
5. 验证项目级安装；
6. 需要自动化构建/预览时，再增加受控工具；否则由 skills 指导 Agent 使用现有 CLI。

### M5.1 微信小程序

**目标 profile**：`wechat-miniprogram`（已完成）

**检测信号**：

- `project.config.json` 存在，且 `compileType` 为 `miniprogram`；
- `miniprogram/` 或 `miniprogramRoot`；
- `app.json` / `pages/` / `.wxml` / `.wxss`；
- `sitemap.json`；
- `package.json` 含 `@vant/weapp`、`mobx-miniprogram`、`miniprogram-simulate`、Jest。

**Skills**：

- 导入 `wx-native-builder`（中英文）；
- `hard-constraints`；
- 可选：小程序测试补充 skill（组件测试/Jest 约定）。

**工具**：

- 先只做 skills + profile 检测；
- 后续可选 `wechat-devtools` CLI 状态/构建/预览；
- 登录、发布、上传仍由人工/CI，不把 AppSecret 放进项目配置。

**平台**：

- skills 跨平台安装；
- 构建/预览需要微信开发者工具，通常 Windows/macOS；
- 无 CLI 或登录态时返回 manual 指引。

**验收**：

- 检测 fixture 能识别原生微信小程序；
- 项目级安装 `wechat-miniprogram`；
- Agent 能按 skill 生成/修改页面、组件、store、service；
- 不读取/不写入 AppSecret。

### M5.2 微信/抖音/H5 小游戏（PixiJS）

**目标 profile**（拆成三个）：

- `pixijs-h5`
- `pixijs-wechat`（已完成）
- `pixijs-douyin`（已完成）

#### M5.2.0 来源审计

| 来源 | 用途 | License | 结论 |
| --- | --- | --- | --- |
| [`pixijs/pixijs-skills`](https://github.com/pixijs/pixijs-skills) | 官方 PixiJS v8 skill | MIT | 引入 `pixijs` |
| [`pixijs/create-pixi`](https://github.com/pixijs/create-pixi) | H5 项目脚手架 | MIT | 作为模板参考 |
| [`gamedev-skills/awesome-gamedev-agent-skills`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills) | PixiJS/Unity 游戏 skills | Apache-2.0 | 后续 Unity 重点使用；PixiJS 暂不重复引入 |
| `cYz26/cy-codex-skills` 的 Pixi 小游戏 skills | 参考 | **无明确 License** | 不直接复制 |
| `Pixifact` | 微信/抖音 PixiJS adapter + CLI | MIT | Bun-first、预发布；只作参考 |
| 微信官方 `weapp-adapter` / `miniprogram-ci` | 微信小游戏 adapter / CI | 官方 / MIT | adapter 作为规范依据；`miniprogram-ci` 后续接入 |
| 抖音官方 `tt-adapter` / `tt-minigame-ide-cli` | 抖音小游戏 adapter / CLI | 官方 / ISC | adapter 作为规范依据；CLI 后续接入 |

#### M5.2.1 H5 PixiJS 基线（已完成）

- 导入官方 `pixijs` skill（MIT，英文）；
- 新增 `pixijs-game`（中英文）：H5 游戏工程结构、主循环、场景、资源、输入、存档、性能、Playwright 冒烟；
- 新增 `pixijs-minigame-adapter`（中英文）：为微信/抖音适配做准备；
- 新增 `pixijs-h5` profile：
  - `pixijs`
  - `pixijs-game`
  - 可选：`playwright-e2e`
- 检测：
  - `pixi.js` / `@pixi/*`；
  - 存在 `project.config.json` 且 `compileType: game` 或 `game.json` 时不归为 H5；
- H5 fixture + 项目级安装验证。

#### M5.2.2 微信小游戏（已完成）

- 新增 `pixijs-wechat` profile；
- 平台 skill `pixijs-wechat-minigame`（中英文）：adapter/API/包体/真机差异；
- 检测 `compileType: game`、`appid: wx*`、`game.json`、`weapp-adapter`；
- `miniprogram-ci` 的 preview/upload 作为后续受控工具；
- 密钥、IP 白名单、上传权限只放 CI/环境变量。

#### M5.2.3 抖音小游戏（已完成）

- 新增 `pixijs-douyin` profile；
- 平台 skill `pixijs-douyin-minigame`（中英文）：`tt-adapter`/`tt` API/包体/真机差异；
- 检测 `compileType: game`、`appid: tt*`、`tt-adapter`、`game.json`；
- `tt-minigame-ide-cli` 的 preview/upload 作为后续受控工具；
- 需要分包时再评估 `@open-dy/tt-wasmsplit-ci`。

#### M5.2.4 Game Doctor（已完成）

- 新增只读 `opc-game-doctor` CLI / `game_doctor` MCP：
  - PixiJS 版本；
  - adapter 存在与加载顺序；
  - `game.json` / `project.config.json`；
  - `unsafe-eval`、`Intl`；
  - 包体/分包提示；
  - 上传工具依赖。

#### M5.2.5 Preview / Upload（已完成）

- 新增 `opc-game-deploy` CLI：
  - `preview` / `upload`；
  - 默认 dry-run，只有 `--confirm` 才联网；
  - 微信使用 `miniprogram-ci` Node API（`type: miniGame`）；
  - 抖音使用 `tt-minigame-ide-cli` / `tmg`；
  - 先跑 `game-doctor`，有 error 阻断；
  - 微信私钥从 `WX_PRIVATE_KEY` 或 `--private-key-path` 读取，临时文件 0600 并清理；
  - 不进入 MCP，保持 MCP 只读。
- CLI 已注册到能力包：`game-deploy`。

#### 验收

- H5 PixiJS 检测与项目级安装通过；
- 微信/抖音 profile 后续按平台接入；
- 不把平台 AppSecret/私钥写入项目。

### M5.3 Unity 游戏（已完成）

**目标 profile**：`unity3d`

**检测信号**：

- `Assets/`、`ProjectSettings/ProjectVersion.txt`；
- `Packages/manifest.json`；
- `*.unity` / `*.cs` / `.sln` / `.csproj`。

**Skills**：

- 新增 `unity3d`（中英文）：目录结构、C# 约定、场景/预制体、ScriptableObject、资源命名、测试、构建目标、IL2CPP、版本控制忽略规则；
- 导入 `awesome-gamedev-agent-skills` 的 9 个 Unity 专项 skills（Apache-2.0）：
  - `unity-csharp-scripting`
  - `unity-input-system`
  - `unity-physics`
  - `unity-animation`
  - `unity-scriptableobjects`
  - `unity-tilemap-2d`
  - `unity-navmesh`
  - `unity-build-pipeline`
  - `unity-build-size`
- 不默认套用 Web/PHP 的 `hard-constraints`；Unity 专属规则在 `unity3d` 内定义。

**工具**：

- 已完成 skills + profile 检测；
- `unity.status` / `unity.build` / `unity.test` 仍后置，只调用 Unity `-batchmode` 固定参数；
- 构建推荐 CI（Windows/macOS runner + Unity license）；
- 本地 license/激活失败时转 manual。

**平台**：

- Unity 编辑器通常 Windows/macOS；
- Linux 本地通常不可用；
- 不上传 Unity license/凭据。

**验收**：

- 检测 `ProjectVersion.txt` 与 Unity 目录；
- 项目级安装 `unity3d`；
- Agent 能按 skill 修改 C#/场景配置并给出构建/测试步骤；
- 本地无法构建时明确提示 CI/manual。

### M5.4 Node.js 后端 + TypeScript + Web Agent 应用（已完成）

**目标 profile**：`node-ts-agent-web`

**检测信号**：

- `package.json` + `tsconfig.json` / `typescript`；
- Node 后端框架（Express/Fastify/Nest/Hono/Koa/Hapi/Restify/Polka/Elysia）；
- Web 前端（Next/Nuxt/Remix/Astro/Svelte/SvelteKit/React/Vue/Angular/Solid/Vite）；
- Agent 相关依赖：`@anthropic-ai/claude-agent-sdk`、`@anthropic-ai/sdk`、`openai`、`ai`、`langchain`、`mastra`、`llamaindex`、MCP v1/v2 包；
- RAG 依赖：`pgvector`、`chromadb`、Qdrant、Weaviate、Pinecone、LangChain/LlamaIndex；
- 服务端入口、API 目录、Docker Compose、`.env.example`、migrations。

**Skills**：

- `typescript-node`（中英文）：Node 24、ESM/NodeNext、strict、目录、配置校验、错误/日志、测试、构建；
- `agent-web-app`（中英文）：前端哑/后端全智/瘦客户端桥接、工具 server/device 分发、WSS、MCP、RAG、沙箱、审批、审计、流式、多租户；
- `claude-agent-sdk`（中英文）：`query()`、流式输入、权限与 `canUseTool`、MCP、skills、会话、hooks、错误处理、服务端集成；
- `mcp-builder`：Anthropic 官方 Apache-2.0 skill，直接导入；
- `agent-security`（中英文）：prompt injection、跨租户、密钥、沙箱、命令执行、WSS、审计、事件响应；
- `llm-gateway`（中英文）：BYOK/平台 key、加密、适配器、配额/计费、故障转移；
- `rag-pipeline`（中英文，可选）：pgvector、分块、混合检索、rerank、引用、删除/重建、评估；
- 复用 `hard-constraints`、`backend-apitest`；有 Web/E2E 时追加 `playwright-e2e`。

**工具**：

- 新增只读 `opc-agent-doctor` CLI 与 `agent_doctor` MCP：
  - TypeScript strict/module；
  - Claude Agent SDK / MCP v1/v2；
  - 服务端入口、Web 框架、scripts、lockfile、Node engine；
  - `.env.example`、`.env` 忽略、浏览器可见密钥；
  - `bypassPermissions` / `allowDangerouslySkipPermissions`；
  - WSS、Docker、迁移、测试。
- Agent 使用现有 shell/项目脚本执行 `npm/pnpm test`、`build`、`dev`；
- 不新增任意 shell 执行器；发布仍走 CI。

**平台**：

- 跨平台；
- Docker 可选，不作为 profile 必需条件。

**验收**：

- 已识别 Node + TS + Web + Agent 依赖；
- 项目级安装 `node-ts-agent-web`；
- Agent 能按 skill 完成 API、Web、Agent 工具调用和测试；
- doctor 能发现 `bypassPermissions`、非 strict TS、浏览器可见密钥等高风险配置；
- 不在仓库中写入模型/平台密钥。

#### 开源复用清单

| 来源 | License | 决策 |
| --- | --- | --- |
| `anthropics/claude-agent-sdk-typescript` | Anthropic 商业条款 | 作为运行时依赖；不复制源码 |
| `modelcontextprotocol/typescript-sdk` | Apache-2.0（新贡献）/ MIT（既有） | 作为 MCP v1/v2 依赖与规范参考 |
| `anthropics/skills` → `mcp-builder` | Apache-2.0 | 直接导入 `skills/mcp-builder` |
| `anthropics/skills` → `claude-api` | Apache-2.0 | 评估后不导入：3MB，且面向 Messages API，与 `claude-agent-sdk` 重叠 |
| `anthropics/skills` → `webapp-testing` | Apache-2.0 | 评估后不导入：Python Playwright，已有 `playwright-e2e` |
| `VoltAgent/awesome-agent-skills` | MIT | 仅为索引，无 skill 内容，不导入 |
| `Alexanderk30/ClaudeMCP` | MIT | 多租户 MCP proxy 架构参考，不复制 |
| `sagemcp/sagemcp` | Apache-2.0 | 多租户 MCP 平台架构参考，不复制 |
| `aws-samples/sample-cloud-native-nanoclaw` | MIT | Agent 平台架构参考，不复制 |
| `aws-samples/sample-agent-platform-with-agentcore` | MIT-style | Agent 平台架构参考，不复制 |

### M5.5 C 语言开发图形引擎（已完成）

**目标 profile**：`c-graphics-engine`

**检测信号**：

- `CMakeLists.txt` 声明 `LANGUAGES C` / `project(... C)`；
- `CMAKE_C_STANDARD`、`src/*.c` / `include/*.h`；
- `find_package(SDL3)`、`SDL3::SDL3`、`SDL_shadercross`；
- `shaders/`、`*.hlsl` / `*.glsl` / `*.spv` / `*.msl` / `*.dxil`；
- `Dockerfile` / `docker/Dockerfile` / compose；
- `CMAKE_EXPORT_COMPILE_COMMANDS`、`.clang-tidy`、CTest。

**Skills**：

- OPC 原创（中英文）：
  - `c-sdl3-engine`：分层、所有权/arena、错误路径、帧循环、GPU 资源生命周期、C# 边界；
  - `c-sdl3-docker`：Dockerfile、SDL3/Vulkan 依赖、SDL_shadercross builder、WSL2 `/dev/dxg`/WSLg、Debug/Release/分析/发布命令；
  - `c-sdl3-gpu`：SDL_GPU device/swapchain、command buffer、pipeline、buffer/texture/sampler、无头渲染；
  - `c-shader-pipeline`：HLSL → SPIR-V/DXIL/MSL、SPIRV-Cross C API、构建阶段编译、产物打包；
  - `c-engine-testing`：CTest、ASan/UBSan、Valgrind、clang-tidy/cppcheck、黄金图像、Docker CI。
- 导入（MIT，英文）：
  - `cmake`
  - `static-analysis`
  - `sanitizers`
  - `valgrind`
  - `custom-allocators`
  - `memory-safe-c-cpp`
  - `gdb`

**工具**：

- 新增只读 `opc-c-engine-doctor` CLI 与 `c_engine_doctor` MCP：
  - CMake C 语言/C 标准、SDL3、编译数据库；
  - `-Wall/-Wextra/-Werror`、ASan/UBSan；
  - Dockerfile 与 clang-tidy/cppcheck/Valgrind/Vulkan 工具链；
  - `.clang-tidy`、CTest、shaders、SDL 入口、arena/所有权、build 忽略。
- 新增 `opc-c-engine-build` Docker CLI：
  - `image` / `build` / `test` / `analyze` / `release` / `shaders`；
  - 默认 dry-run，`--confirm` 才执行 `docker build/run`；
  - 固定模板 + 白名单参数，不接受任意 shell；
  - 所有构建、测试、静态分析和发布都在容器内。

**Docker 约束**：

- 开发、测试、静态分析、发布全部基于 Docker；
- 宿主机不安装 SDL3/clang-tidy/Valgrind/编译器；
- WSL2 项目放在 Linux 文件系统；GPU 用 `/dev/dxg`，窗口用 WSLg；
- Release 产物在容器内生成；
- 着色器在构建阶段离线编译，不在运行时编译。

**开源复用清单**：

| 来源 | License | 决策 |
| --- | --- | --- |
| `mohitmishra786/low-level-dev-skills` | MIT | 导入 `cmake`、`static-analysis`、`sanitizers`、`valgrind`、`custom-allocators`、`memory-safe-c-cpp`、`gdb` |
| `ibitato/std-c99-proj-skill` | MIT | 评估后不导入：C99/arena/Valgrind 思路吻合，但脚本基于 Podman；改为 OPC Docker 版 |
| `Nebulavenus/forge-gpu` | zlib | 评估后不导入：SDL3 GPU 教学与 skill 与 `forge_*` 头文件/课程强耦合；作为外部参考 |
| `wshobson/agents` → `memory-safety-patterns` | MIT | 与已导入 `memory-safe-c-cpp` 重叠，不重复导入 |
| `felipeerias/clangd-mcp-server` | MPL-2.0 | 评估后不导入：文件级 copyleft，且 MCP 会引入额外常驻进程 |
| `ibuildrun/clangd-mcp` | MIT | 作为未来可选 C/C++ 语义工具参考，不纳入首批 |

**验收**：

- 识别 CMake + C + SDL3 + Docker 项目；
- 项目级安装 `c-graphics-engine`；
- Agent 能按 skill 编写 C/SDL3 渲染代码并给出 Docker 构建/测试/发布步骤；
- doctor 能发现缺少 Docker、ASan、clang-tidy、CTest、build 忽略等问题；
- `c-engine-build` 默认不执行 Docker，`--confirm` 才运行。

### M5 验收顺序

| 顺序 | profile | 交付重点 | 状态 |
| --- | --- | --- | --- |
| 1 | `wechat-miniprogram` | 微信小程序 skills + 检测 + 项目级安装 | 已完成（skills + profile + 检测 + 安装） |
| 2 | `pixijs-h5` / `pixijs-wechat` / `pixijs-douyin` | H5、微信、抖音、Game Doctor、preview/upload 已完成 | M5.2.1–M5.2.5 已完成 |
| 3 | `unity3d` | Unity skills + 检测 | 已完成（batchmode 工具后置） |
| 4 | `node-ts-agent-web` | Node/TS/Web/Agent skills + 检测 + Agent Doctor | 已完成 |
| 5 | `c-graphics-engine` | C/SDL3 skills + 检测 + C Engine Doctor + Docker 构建 CLI | 已完成 |

---

## 10. 后续

- M5 各 profile 实现与验收；
- 按需增加受控构建/预览工具，优先使用官方 CLI；
- 长任务/异步执行只在确有需要时引入，不先做通用 flow 引擎。
