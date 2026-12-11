# OPC Capabilities

OPC 的**编程助手能力包**：只读项目扫描、项目类型检测、`opc-projects` MCP，以及按项目类型安装的 skills。

> 安装、状态、回滚、卸载、助手配置写入和项目记录删除由
> [`opc-maintenance`](https://gitee.com/lighter_cd_admin/opc-maintenance) 负责。
> 本项目不提供安装/回滚实现，也不提供破坏性项目操作。

## 能力

| 类型 | ID | 说明 |
| --- | --- | --- |
| CLI | `project-scan` | 只读扫描编程助手会话元数据，输出 `OPC_PROJECT` JSONL |
| CLI | `project-profile` | 只读检测项目类型并推荐能力 profile / skills |
| CLI | `game-doctor` | 只读诊断 PixiJS H5/小游戏（版本、adapter 顺序、包体/工具链） |
| CLI | `game-deploy` | 微信/抖音小游戏 preview/upload（默认 dry-run，`--confirm` 才联网） |
| CLI | `agent-doctor` | 只读诊断 Node/TypeScript Agent（TS strict、SDK/MCP、密钥边界、bypassPermissions、WSS） |
| CLI | `c-engine-doctor` | 只读诊断 C/SDL3 图形引擎（CMake、SDL3、ASan、Docker、clang-tidy、CTest、shaders） |
| CLI | `c-engine-build` | C/SDL3 Docker 构建/测试/分析/发布（默认 dry-run，`--confirm` 才执行） |
| MCP | `opc-projects` | `scan_projects` / `capability_status` / `detect_project_profile` / `game_doctor` / `agent_doctor` / `c_engine_doctor` |
| skill | `project-discovery` | 指示助手运行扫描并原样输出 |
| skill | `hard-constraints` | 通用硬性质量约束 |
| skill | `lnmp-docker` | LNMP Docker 环境 |
| skill | `lnmp-unittest` | PHPUnit 单元测试 |
| skill | `thinkphp-8` | ThinkPHP 8 规范 |
| skill | `slimframework-4` | Slim Framework 4 规范 |
| skill | `backend-apitest` | API 功能测试 |
| skill | `backend-pagetest` | 页面集成测试 |
| skill | `playwright-e2e` | Playwright 浏览器 E2E |
| skill | `cronbackup-docker` | 可选：LNMP 数据库备份 |
| skill | `wx-native-builder` | 微信小程序原生开发（TypeScript + Vant Weapp + mobx-miniprogram） |
| skill | `pixijs` | PixiJS v8 官方技能（MIT，英文） |
| skill | `pixijs-game` | PixiJS H5 游戏工程规范 |
| skill | `pixijs-minigame-adapter` | 微信/抖音小游戏适配规范 |
| skill | `pixijs-wechat-minigame` | PixiJS 微信小游戏平台规范 |
| skill | `pixijs-douyin-minigame` | PixiJS 抖音小游戏平台规范 |
| skill | `unity3d` | Unity 6.3 LTS 项目总览 |
| skill | `unity-*` | 9 个 Unity 专项 skill（C#/输入/物理/动画/ScriptableObject/Tilemap/NavMesh/构建/包体） |
| skill | `typescript-node` | Node 24 + TypeScript 工程规范 |
| skill | `agent-web-app` | 多租户 Web Agent 应用架构（前端哑、后端全智、瘦客户端桥接） |
| skill | `claude-agent-sdk` | Claude Agent SDK TypeScript 集成规范 |
| skill | `mcp-builder` | Anthropic 官方 MCP server 构建技能（Apache-2.0，英文） |
| skill | `agent-security` | Agent 安全、沙箱、跨租户隔离与审计 |
| skill | `llm-gateway` | BYOK / 平台 key 统一 LLM Gateway |
| skill | `rag-pipeline` | pgvector RAG 管道与租户过滤 |
| skill | `c-sdl3-engine` | 纯 C + SDL3 图形引擎工程规范 |
| skill | `c-sdl3-docker` | C/SDL3 Docker 开发、WSL2 GPU 与发布 |
| skill | `c-sdl3-gpu` | SDL3 GPU 管线、资源生命周期与无头测试 |
| skill | `c-shader-pipeline` | HLSL → SPIR-V/DXIL/MSL 离线编译 |
| skill | `c-engine-testing` | CTest、ASan/UBSan、Valgrind、黄金图像与 Docker CI |
| skill | `cmake` / `static-analysis` / `sanitizers` / `valgrind` / `custom-allocators` / `memory-safe-c-cpp` / `gdb` | 导入的 C 低层工程 skills（MIT，英文） |

大多数 skills 提供 `zh-cn` 和 `en` 两套目录；安装时通过 `--locale` 选择。`mcp-builder`、Unity 专项 skill 和 `skills/c/*` 为英文，中文安装保留英文参考并配合 OPC 中文总览/架构 skill。

## 项目 profile

manifest 增加 `profiles`，按项目类型组织 skills：

| profile | 用途 |
| --- | --- |
| `web-h5-php` | Web/H5 前端 + PHP 后端 |
| `php-backend` | 纯 PHP 后端 |
| `wechat-miniprogram` | 微信小程序 |
| `pixijs-h5` | PixiJS H5 小游戏 |
| `pixijs-wechat` | PixiJS 微信小游戏 |
| `pixijs-douyin` | PixiJS 抖音小游戏 |
| `unity3d` | Unity 3D 游戏 |
| `node-ts-agent-web` | Node.js + TypeScript Web Agent 应用 |
| `c-graphics-engine` | 纯 C + SDL3 图形引擎 |

`web-h5-php` 的框架技能按检测结果选择：

- ThinkPHP → `thinkphp-8`
- Slim → `slimframework-4`

`cronbackup-docker` 是可选能力，不默认安装。

`wechat-miniprogram` 当前只包含 skills + 检测；开发者工具构建/预览后续再接入。

`pixijs-h5` 使用官方 `pixijs` skill（英文）加 OPC 的 `pixijs-game`；中文 profile 保留官方英文参考，并安装中文游戏/适配 skill。

`pixijs-wechat` / `pixijs-douyin` 额外包含 `pixijs-minigame-adapter` 和对应平台 skill。

`unity3d` 包含 OPC 中文总览 + 9 个英文 Unity 专项 skill；专项 skill 来自 Apache-2.0 的 awesome-gamedev-agent-skills，见 `skills/ATTRIBUTION.md`。

`node-ts-agent-web` 默认包含 `typescript-node`、`agent-web-app`、`claude-agent-sdk`、`mcp-builder`、`agent-security`、`llm-gateway`、`hard-constraints`、`backend-apitest`；检测到 Web/E2E 时追加 `playwright-e2e`，检测到 pgvector/向量库依赖时追加 `rag-pipeline`。`mcp-builder` 为 Apache-2.0 英文官方 skill；其余 Agent skill 为 OPC 中英文原创。

`c-graphics-engine` 包含 OPC 原创的 `c-sdl3-engine` / `c-sdl3-docker` / `c-sdl3-gpu` / `c-shader-pipeline` / `c-engine-testing`，以及 7 个 MIT 的 C 低层工程 skill（`cmake`、`static-analysis`、`sanitizers`、`valgrind`、`custom-allocators`、`memory-safe-c-cpp`、`gdb`）。开发、测试、静态分析和发布都要求 Docker；`c-engine-build` 默认只打印 Docker 命令，`--confirm` 才执行。

## 使用

```bash
# 只读检测项目类型
opc-project-profile detect --project /path/to/project --format json

# 只读诊断 PixiJS H5/小游戏
opc-game-doctor doctor --project /path/to/project --format json

# 只读诊断 Node/TypeScript Agent 应用
opc-agent-doctor doctor --project /path/to/project --format json

# 只读诊断 C/SDL3 图形引擎
opc-c-engine-doctor doctor --project /path/to/engine --format json

# C/SDL3 Docker 构建（默认 dry-run）
opc-c-engine-build image   --project /path/to/engine
opc-c-engine-build build   --project /path/to/engine --build-type Debug --jobs 8
opc-c-engine-build test    --project /path/to/engine
opc-c-engine-build analyze --project /path/to/engine
opc-c-engine-build release --project /path/to/engine
opc-c-engine-build shaders --project /path/to/engine --platform VULKAN

# 真正执行
opc-c-engine-build test --project /path/to/engine --confirm

# preview/upload：默认只打印计划
opc-game-deploy preview --project /path/to/project
opc-game-deploy upload --project /path/to/project --version 1.0.0 --desc "release"

# 真正执行（需要凭据/登录）
opc-game-deploy preview --project /path/to/project --confirm
opc-game-deploy upload --project /path/to/project --version 1.0.0 --confirm

# MCP server（stdio）
opc-projects-mcp

# 由 opc-maintenance 安装到项目级
opc-maintain install \
  --pack <pack-dir|pack.tar.gz> \
  --ref dev \
  --scope project \
  --project /path/to/project \
  --profile web-h5-php \
  --locale zh-cn \
  --targets auto

# Node/TypeScript Agent 项目
opc-maintain install \
  --pack <pack-dir|pack.tar.gz> \
  --ref dev \
  --scope project \
  --project /path/to/agent-app \
  --profile node-ts-agent-web \
  --locale zh-cn \
  --targets auto

# C/SDL3 图形引擎项目
opc-maintain install \
  --pack <pack-dir|pack.tar.gz> \
  --ref dev \
  --scope project \
  --project /path/to/engine \
  --profile c-graphics-engine \
  --locale zh-cn \
  --targets auto
```

检测结果里的 `recommended.capabilities` 可以直接传给 `opc-maintain install --capabilities`，
用于精确安装框架技能（如 ThinkPHP/Slim）：

```bash
opc-maintain install --pack <pack> --ref dev --scope project --project /path/to/project \
  --capabilities hard-constraints,lnmp-docker,lnmp-unittest,backend-apitest,backend-pagetest,playwright-e2e,thinkphp-8 \
  --locale zh-cn --targets auto
```

项目可以用 `<project>/.opc/capabilities.json` 覆盖检测结果：

```json
{
  "profile": "web-h5-php",
  "include": ["cronbackup-docker"],
  "exclude": ["backend-pagetest"],
  "locale": "en"
}
```

## 能力包 manifest v2

```json
{
  "schemaVersion": 2,
  "pack": {
    "id": "opc-capabilities",
    "version": "0.3.0",
    "ref": "dev",
    "commit": "dev",
    "minNode": "24"
  },
  "profiles": {
    "web-h5-php": {
      "title": "Web/H5 + PHP backend",
      "capabilities": ["hard-constraints", "lnmp-docker", "lnmp-unittest", "backend-apitest"],
      "frameworkCapabilities": {
        "thinkphp": ["thinkphp-8"],
        "slim": ["slimframework-4"]
      },
      "optionalCapabilities": ["cronbackup-docker"]
    }
  },
  "capabilities": [
    {
      "id": "lnmp-docker",
      "kind": "skill",
      "version": "0.3.0",
      "path": "skills/zh-cn/lnmp-docker",
      "sha256": "<zh-dir-sha256>",
      "locales": {
        "en": { "path": "skills/en/lnmp-docker", "sha256": "<en-dir-sha256>" }
      },
      "targets": ["claude-code", "codex", "opencode", "codebuddy"]
    }
  ]
}
```

skill 目录哈希算法：按相对路径排序，对每个文件记录 `path\0sha256\n`，再整体 sha256。

## 构建与发布

```bash
npm install
npm run typecheck
npm test
npm run build
npm run manifest
```

能力包 tarball：

```bash
npm run package -- --out artifacts --ref v0.3.0 --commit <40hex>
```

产物：

```text
artifacts/
  opc-capabilities-pack-<version>-<short>.tar.gz
  SHA256SUMS
  release.json
```

`release.json` 可直接用于 `opc-maintenance` 的 `pack_index`。

## 不负责

- 安装 / 回滚 / 卸载；
- 写编程助手 skill/MCP 配置；
- 删除项目/session 记录；
- 任意 shell / 项目执行器 / 发布凭据；
- 维护工具自身分发。

这些属于 `opc-maintenance`、`agent-bridge` 或 CI。

## 安全

- 扫描只读元数据：不读 prompt、回复、工具参数、源文件、环境变量、令牌或 shell history；
- profile 检测只读项目结构/依赖元数据，不读源码正文、不写配置；
- 仓库不提交 `dist/`；发布包必须包含构建后的 `dist/`；
- 能力包不提供破坏性入口；
- 每个能力条目固定 sha256，skill 使用目录哈希；
- imported skills 的 MIT 授权与来源见 `skills/ATTRIBUTION.md`。
