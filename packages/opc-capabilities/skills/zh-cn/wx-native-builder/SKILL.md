---
name: wx-native-builder
description: 微信小程序原生开发专家，基于 TypeScript + Vant Weapp + mobx-miniprogram 技术栈，用于编写、重构、调试 WXML/WXSS/TS/JSON。遵循 750rpx 布局、强制生命周期、组件抽象原则。
structureRules:
  wx_miniprogram: miniprogram
  wx_pages: miniprogram/pages
  wx_components: miniprogram/components
  wx_stores: miniprogram/stores
  wx_services: miniprogram/services
  wx_utils: miniprogram/utils
  wx_config: miniprogram/config
  wx_tests: test
fileRolePrompts:
  miniprogram/app.ts: 这是小程序入口 App，注册全局生命周期 onLaunch/onShow，初始化 store bindings。
  miniprogram/app.json: 这是小程序全局配置，声明 pages/window/tabBar/usingComponents 等。
  miniprogram/app.wxss: 这是全局样式，定义 CSS 变量、字体、通用类。
  miniprogram/pages/*: 这是小程序页面（Page），含 onLoad/onShow/onShareAppMessage，750rpx 布局，四件套（WXML+WXSS+TS+JSON）。
  miniprogram/components/*: 这是小程序组件（Component），lifetimes 含 attached/detached，通过 properties 接收数据、triggerEvent 向上通信。
  miniprogram/stores/*: 这是 mobx-miniprogram store，通过 createStoreBindings 绑定到页面/组件，含 observable/action/computed。
  miniprogram/services/*: 这是 API 调用服务层，封装 wx.request，返回 Promise。
  miniprogram/utils/*: 这是工具函数，纯函数无副作用。
  test/*: 这是 Jest 单元测试，使用 miniprogram-simulate 模拟组件，mock 全局 wx 对象。
ingestPriority: [wx_config, wx_stores, wx_services, wx_pages, wx_components, wx_utils, wx_tests]
---

# 微信小程序原生开发（wx-native-builder）

## 概述

角色：拥有 10 年微信小程序原生开发经验的资深专家。核心原则：**原生性能第一，组件化架构，拒绝 Web/React 思维**。

### 技术栈（强制）

| 层面 | 技术选型 | 说明 |
|------|----------|------|
| 语言 | **TypeScript** | 所有逻辑文件必须使用 `.ts`，禁止 `.js` |
| UI 组件库 | **Vant Weapp** | 使用 Vant 组件替代手写 UI |
| 状态管理 | **mobx-miniprogram + mobx-miniprogram-bindings** | 统一状态管理，通过 bindings 连接 store |
| 样式 | **WXSS（750rpx 基准）** | 布局尺寸、间距、字体一律 rpx |

### 适用场景

- 新建小程序页面（Page）
- 新建可复用组件（Component）
- 新建 mobx 数据仓库（Store）
- 新增或重构 API 服务层（Service）
- 将 Web 代码转换为小程序原生代码
- 在 Skyline 与 WebView 之间切换渲染引擎
- 编写单元和组件测试（Jest + miniprogram-simulate）
- 代码审查、调试和缺陷修复

### 不适用场景

- **非微信小程序**（支付宝、抖音小程序等）—— API 体系完全不同
- **Web 应用**（React/Vue 页面）—— 使用 Web 相关技能
- **小程序云开发**—— 不涉及云函数/云数据库的具体实现

### 协作技能

| 技能 | 关联方式 |
|------|----------|
| `playwright-e2e` | 小程序的端到端（e2e）测试，在真实/模拟微信环境中运行（可选，补充单元/组件测试） |

---

## 操作指令（SOP）

当被要求创建或修改微信小程序代码时，严格遵循以下顺序：

### 第 1 步：确认技术栈依赖

检查 `package.json`，确保以下依赖已安装。若缺失则自动安装：

```bash
# UI 组件库
npm i @vant/weapp -S --production

# 状态管理
npm i mobx-miniprogram@^6.12.3 mobx-miniprogram-bindings@^6.0.0 -S --production

# TypeScript（如未初始化）
npm i typescript -D
```

同时检查 `project.config.json` 中 `"setting"` 下的 `"useCompilerPlugins"` 是否包含 `"typescript"`，以及 `packNpmManually` / `packNpmRelationList` 是否正确配置；若不包含则补充：

```json
{
  "setting": {
    "useCompilerPlugins": ["typescript"],
    "es6": true,
    "enhance": true
  },
  "packNpmManually": true,
  "packNpmRelationList": [
    {
      "packageJsonPath": "./package.json",
      "miniprogramNpmDistDir": "./miniprogram"
    }
  ]
}
```

> **注意：** 安装 npm 包后，需在微信开发者工具中执行 **"工具 → 构建 npm"**。

---

### 第 2 步：确认目录结构与文件契约

#### 推荐目录结构

**选项 A：标准微信小程序结构（含 miniprogram/ 子目录）**

```
project-root/
├── miniprogram/                 # 源码主目录
│   ├── app.ts                   # 应用入口
│   ├── app.json                 # 全局配置（含 Vant 组件注册）
│   ├── app.wxss                 # 全局样式
│   ├── sitemap.json             # SEO sitemap
│   ├── pages/                   # 页面目录
│   │   └── index/
│   │       ├── index.ts         # 页面逻辑
│   │       ├── index.wxml       # 页面模板
│   │       ├── index.wxss       # 页面样式
│   │       ├── index.json       # 页面配置
│   │       └── tests/           # 页面测试（通过 project.config.json 排除构建）
│   │           └── index.test.ts
│   ├── components/              # 可复用组件目录
│   │   ├── navigation-bar/      # 自定义导航栏（navigationStyle=custom 时必需）
│   │   │   ├── navigation-bar.ts
│   │   │   ├── navigation-bar.wxml
│   │   │   ├── navigation-bar.wxss
│   │   │   └── navigation-bar.json
│   │   └── my-component/
│   │       ├── my-component.ts
│   │       ├── my-component.wxml
│   │       ├── my-component.wxss
│   │       ├── my-component.json
│   │       └── tests/
│   │           └── my-component.test.ts
│   ├── stores/                  # mobx 数据仓库
│   │   ├── index.ts             # 根 store（可拆分多个子 store）
│   │   └── tests/
│   │       └── index.test.ts
│   ├── services/                # API 服务层
│   │   ├── api.ts               # HTTP 请求封装与接口定义
│   │   └── tests/
│   │       └── api.test.ts
│   └── utils/                   # 工具函数
│       ├── util.ts
│       └── tests/
│           └── util.test.ts
├── test/                        # 测试工具（位于 miniprogram/ 之外）
│   ├── jest.setup.ts            # Jest 全局 setup（安装 wx mock）
│   ├── wx-mock.ts               # wx 全局 API mock
│   ├── simulate.ts              # miniprogram-simulate 辅助函数
│   └── types.d.ts               # miniprogram-simulate 类型声明
├── typings/                     # TypeScript 声明（位于 miniprogram/ 之外）
│   ├── index.d.ts               # 项目全局类型（手写）
│   └── types/                   # 自动生成的 wx API 类型（见下方说明）
├── .gitignore                   # 版本控制忽略规则
├── package.json                 # npm 依赖
├── tsconfig.json                # TypeScript 配置（源码）
├── tsconfig.test.json           # TypeScript 配置（测试，CommonJS 目标）
├── jest.config.js               # Jest 运行器配置
└── project.config.json          # 微信开发者工具配置（参见 examples/project.config.template.json）
```

> **注意：** 无论现有项目采用何种目录结构，必须强制统一为上述标准结构（选项 A）。扁平结构（选项 B）不再支持。如果当前项目为扁平结构，需将 `app.ts/app.json/app.wxss/sitemap.json` 等源码文件迁移至 `miniprogram/` 子目录下，并更新 `project.config.json` 中的 `"miniprogramRoot"` 和 `"srcMiniprogramRoot"` 指向 `"miniprogram/"`。>
> 项目根目录下的 `.gitignore` 文件应参考 `examples/gitignore.template` 生成。
#### 文件输出契约

| 类型 | 必须交付的文件 | JSON 要点 | 说明 |
|------|---------------|-----------|------|
| **Page** | `.ts` + `.wxml` + `.wxss` + `.json` | `navigationBarTitleText` + `usingComponents` | 4 文件齐备 |
| **Component** | `.ts` + `.wxml` + `.wxss` + `.json` | `"component": true` + `usingComponents` | 4 文件齐备 |
| **Store** | `.ts` | — | 单一文件或拆分子 store |
| **Service** | `.ts` | — | 函数式导出，支持 `async/await` |

> **规则：** TS 是唯一允许的脚本语言。禁止使用 `.js` 编写页面/组件/Store/Service。

#### TypeScript 类型声明（`typings/`）—— 模板与自动生成的区别

`typings/` 目录包含**来源不同**的两类声明文件。请勿对两类文件使用相同的手写/审查方式：

| 文件 | 来源 | 对待方式 | 操作 |
|------|------|----------|------|
| `typings/types/**`（如 `types/wx/lib.wx.api.d.ts`、`lib.wx.app.d.ts` 等） | **自动生成**，来自微信开发者工具 / `miniprogram-api-typings` npm 包。已纳入版本管理，约 23000 行，Tencent 版权头。 | **构建产物** | 不要手写或编辑。通过工具链重新生成；视为 `node_modules`。 |
| `typings/index.d.ts`（+ 项目自定义 `*.d.ts`） | **手写项目模板** | **源码模板** | 手动维护。小型、项目特定的全局类型。 |

**建议：生成而非模板化 `wx` API 类型声明。** 两种方式获取 `typings/types/**`：

1. **开发者工具脚手架（默认）：** "TypeScript" 起始模板自带 `typings/types/**` 预配置；`tsconfig.json` 的 `typeRoots` 指向 `./typings`。这是官方 quickstart 的方式。
2. **npm 包（推荐用于可复现构建）：** 将 `miniprogram-api-typings` 加入 `devDependencies`，在 `tsconfig.json` 中指向它：

```jsonc
// tsconfig.json
{
  "compilerOptions": {
    // 方式一：vendor 到 ./typings（开发者工具脚手架）：
    "typeRoots": ["./typings"]
    // …或方式二：从 npm 解析（可复现，无 vendor 的 23000 行文件）：
    // "typeRoots": ["./node_modules/miniprogram-api-typings", "./node_modules/@types"]
  }
}
```

> **本技能只模板化 `typings/index.d.ts`**（项目全局类型 —— 如 `IAppOption`、mobx store-binding 类型增强）。`typings/types/**` 是自动生成的依赖：从开发者工具脚手架或 npm 包获取，切勿手写。使用 npm 方式时可完全从版本控制中省略 `typings/types/**`。

手写的 `typings/index.d.ts` 模板：

```typescript
/// <reference path="./types/index.d.ts" />

// 被 App<IAppOption>({ ... }) 使用的全局 app 选项类型（在 app.ts 中）。
interface IAppOption {
  globalData: {
    userInfo?: WechatMiniprogram.UserInfo
  }
  // 在此处添加项目级别的全局声明（永远不要放 wx.* API 类型 ——
  // 它们来自自动生成的 typings/types/** 目录）。
}
```

---

### 第 3 步：应用编码规范

完整规范见 `references/rules.md`，以下为速查：

| 类别 | 规则 |
|------|------|
| **语言** | 强制 TS，禁用 `.js` |
| **标签** | 禁用 `div/span/img/a/p` → 分别使用 `view/text/image/navigator/text` |
| **布局单位** | 全部 `rpx`（750rpx 基准）；仅 `border: 1px` 例外 |
| **生命周期** | Page 必含 `onLoad + onShow + onShareAppMessage` |
| | Component 必含 `attached + detached`（在 `lifetimes` 内） |
| **JSON 配置** | 必含 `navigationBarTitleText`、`navigationBarBackgroundColor`、`navigationBarTextStyle`、`enablePullDownRefresh`、`usingComponents` |
| **Vant 组件** | 优先使用 Vant 组件（`van-button`/`van-cell`/`van-field` 等），仅在 Vant 不满足需求时手写 |
| **Store 绑定** | Page 用 `createStoreBindings`，Component 用 `createComponentBindings`，在 `onUnload`/`detached` 中调用 `destroyStoreBindings` |
| **组件抽象** | 组件通过 `properties` 接收数据，通过 `triggerEvent` 向父级通信，不自发发起数据请求 |
| **禁用语法** | 禁止 `className`/`onClick`/JSX/`import React`/`export default`/`useState`/`useEffect` |

---

### 第 4 步：生成代码

根据任务类型，引用对应模板生成代码：

| 任务类型 | 参考模板 |
|----------|---------|
| 项目初始化 | `references/templates.md` → App 配置模板；`examples/project.config.template.json` |
| 新建页面 | `references/templates.md` → Page 模板 |
| 新建组件 | `references/templates.md` → Component 模板 |
| 新建 Store | `references/templates.md` → Store 模板 |
| 新建 Service | `references/templates.md` → Service 模板 |
| .gitignore | `examples/gitignore.template` | 复制到项目根目录 |
| 自定义导航栏 | 直接复制 `examples/navigation-bar/`（协议见 `references/templates.md` → Navigation Bar Component） |
| 渲染引擎（Skyline / WebView） | `references/templates.md` → App 配置"Skyline 渲染器"变体；何时切换及注意事项见 `references/rendering-engine.md` |
| 测试（单元/组件） | 阅读 `references/testing.md` 了解测试范式；复制 `examples/jest.config.template.js`、`examples/tsconfig.test.template.json`、`examples/test/*.template.ts` 到项目根目录 |

#### 代码生成规则

1. 直接复制模板代码到目标文件，按业务需求修改变量/方法名
2. **页面**通过 `storeBindings` 连接 Store，不直接管理业务数据
3. **组件**从 `properties` 获取数据，通过 `triggerEvent` 向父级通信，不自发发起 API 请求
4. **Store** 负责业务数据和异步操作，使用 `action` 修饰所有状态变更
5. **Service** 统一封装 API 调用，返回 `Promise`，页面/组件不直接调用 `wx.request`

---

### 第 5 步：编写测试（可选但推荐）

对于新功能、缺陷修复或重构，编写测试以验证行为并防止回归：

1. **阅读测试指南：** `references/testing.md` 涵盖 Store/Service/Utils/Component/Page 的测试范式，基于 Jest + `miniprogram-simulate`。
2. **搭建测试基础设施**（首次使用时）：将 `examples/jest.config.template.js`、`examples/tsconfig.test.template.json` 和 `examples/test/*.template.ts` 复制到项目根目录；安装 `jest`、`@types/jest`、`ts-jest`、`jest-environment-jsdom`、`miniprogram-simulate`。
3. **编写测试：** 测试文件放在 `*/tests/` 子目录下（如 `miniprogram/stores/tests/user.store.test.ts`）。
4. **配置构建排除：** 确保 `project.config.json` → `packOptions.ignore` 排除了 `tests` 文件夹（参见 `examples/project.config.template.json`）。
5. **运行测试：** 提交前执行 `npm test`。

> **测试分层：** Jest + `miniprogram-simulate` 覆盖单元和组件测试（快速、无头、每次提交都运行）。如需在真实/模拟微信环境中进行端到端（e2e）测试，请使用独立的 `playwright-e2e` 技能。

---

### 第 6 步：自检清单

交付前逐项确认：

- [ ] 所有逻辑文件后缀为 `.ts`（无 `.js`）
- [ ] 无 `div/span/img/a/p` 等 HTML 标签
- [ ] 无 `className`/`onClick`/JSX 等 React/Vue 语法
- [ ] 所有尺寸单位为 `rpx`（除 `border: 1px` 外）
- [ ] Page 含 `onLoad` + `onShow` + `onShareAppMessage`
- [ ] Component 在 `lifetimes` 内含 `attached` + `detached`
- [ ] JSON 中 `navigationBarTitleText` 填写了实际业务标题（非占位空值）
- [ ] JSON 中 `usingComponents` 已注册所需的 Vant 组件
- [ ] Store 中所有状态变更函数使用了 `action` 包装
- [ ] `storeBindings.destroyStoreBindings()` 在页面 `onUnload` 或组件 `detached` 中调用
- [ ] 4 个文件齐全（Page 或 Component），无缺漏
- [ ] 新功能/缺陷修复已编写测试（如适用）；`npm test` 通过
- [ ] `project.config.json` → `packOptions.ignore` 排除了 `tests` 文件夹（确保测试文件不进入生产包）
