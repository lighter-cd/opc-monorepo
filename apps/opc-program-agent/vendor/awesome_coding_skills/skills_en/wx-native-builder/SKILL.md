---
name: wx-native-builder
description: "WeChat Mini Program native development expert using TypeScript + Vant Weapp + mobx-miniprogram tech stack. Used for writing, refactoring, and debugging WXML/WXSS/TS/JSON. Enforces 750rpx layout, mandatory lifecycle hooks, and component abstraction principles."
---

# WeChat Mini Program Native Development (wx-native-builder)

## Overview

Role: Senior expert with 10 years of WeChat Mini Program native development experience. Core principles: **native performance first, component-based architecture, reject Web/React mindset**.

### Tech Stack (Mandatory)

| Layer | Choice | Description |
|-------|--------|-------------|
| Language | **TypeScript** | All logic files must use `.ts`, `.js` is prohibited |
| UI Library | **Vant Weapp** | Use Vant components instead of hand-written UI |
| State Management | **mobx-miniprogram + mobx-miniprogram-bindings** | Unified state management via store bindings |
| Styling | **WXSS (750rpx base)** | Layout, spacing, font sizes all use rpx |

### When to Use

- Creating new Mini Program pages (Page)
- Creating reusable components (Component)
- Creating mobx data stores (Store)
- Adding or refactoring API service layers (Service)
- Converting web code to native Mini Program code
- Switching the rendering engine between Skyline and WebView
- Writing unit and component tests (Jest + miniprogram-simulate)
- Code review, debugging, and bug fixing

### When NOT to Use

- **Non-WeChat Mini Programs** (Alipay, Douyin, etc.) — completely different API systems
- **Web applications** (React/Vue pages) — use the relevant web skills
- **Mini Program Cloud Development** — does not cover cloud function/database implementation specifics

### Related Skills

| Skill | Relationship |
|-------|-------------|
| `playwright-e2e` | End-to-end (e2e) testing for Mini Programs in real/simulated WeChat environment (optional) |

---

## Standard Operating Procedure (SOP)

When asked to create or modify WeChat Mini Program code, strictly follow this sequence:

### Step 1: Verify Tech Stack Dependencies

Check `package.json` to ensure the following dependencies are installed. Install automatically if missing:

```bash
# UI library
npm i @vant/weapp -S --production

# State management (pin specific versions for compatibility)
npm i mobx-miniprogram@^6.12.3 mobx-miniprogram-bindings@^6.0.0 -S --production

# TypeScript (if not already initialized)
npm i typescript -D
```

Also check that `"useCompilerPlugins"` under `"setting"` in `project.config.json` includes `"typescript"`, and that `packNpmManually` / `packNpmRelationList` are correctly configured; add them if missing:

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

> **Note:** After installing npm packages, run **"Tools → Build npm"** in the WeChat DevTools.

---

### Step 2: Confirm Directory Structure and File Contract

#### Recommended Directory Structure

**Option A: Standard WeChat Mini Program structure (with miniprogram/ subdirectory)**

```
project-root/
├── miniprogram/                 # Main source directory
│   ├── app.ts                   # App entry
│   ├── app.json                 # Global config (includes Vant component registration)
│   ├── app.wxss                 # Global styles
│   ├── sitemap.json             # SEO sitemap
│   ├── pages/                   # Page directory
│   │   └── index/
│   │       ├── index.ts         # Page logic
│   │       ├── index.wxml       # Page template
│   │       ├── index.wxss       # Page styles
│   │       ├── index.json       # Page config
│   │       └── tests/           # Page tests (excluded from build via project.config.json)
│   │           └── index.test.ts
│   ├── components/              # Reusable component directory
│   │   ├── navigation-bar/      # Custom nav bar (required if navigationStyle=custom)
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
│   ├── stores/                  # mobx data stores
│   │   ├── index.ts             # Root store (can split into sub-stores)
│   │   └── tests/
│   │       └── index.test.ts
│   ├── services/                # API service layer
│   │   ├── api.ts               # HTTP request wrapper and interface definitions
│   │   └── tests/
│   │       └── api.test.ts
│   └── utils/                   # Utility functions
│       ├── util.ts
│       └── tests/
│           └── util.test.ts
├── test/                        # Test harness (outside miniprogram/)
│   ├── jest.setup.ts            # Jest global setup (install wx mock)
│   ├── wx-mock.ts               # wx global API mock
│   ├── simulate.ts              # miniprogram-simulate helpers (loadPage, reinstallWxMock)
│   └── types.d.ts               # Ambient types for miniprogram-simulate
├── typings/                     # TypeScript declarations (outside miniprogram/)
│   ├── index.d.ts               # Project ambient types (hand-written)
│   └── types/                   # Auto-generated wx API typings (see note below)
├── .gitignore                   # Version control ignore rules
├── package.json                 # npm dependencies
├── tsconfig.json                # TypeScript config (source)
├── tsconfig.test.json           # TypeScript config (tests, CommonJS target)
├── jest.config.js               # Jest runner configuration
└── project.config.json          # WeChat DevTools config (see examples/project.config.template.json)
```

> **Note:** This standard structure (Option A) is now mandatory for all projects, regardless of their current layout. The flat structure (Option B) is no longer supported. If the current project uses a flat layout, migrate source files (`app.ts/app.json/app.wxss/sitemap.json` etc.) into the `miniprogram/` subdirectory, and update `"miniprogramRoot"` and `"srcMiniprogramRoot"` in `project.config.json` to point to `"miniprogram/"`.
>
> The `.gitignore` file at the project root should be generated from `examples/gitignore.template`.

#### File Output Contract

| Type | Required Files | JSON Essentials | Notes |
|------|---------------|-----------------|-------|
| **Page** | `.ts` + `.wxml` + `.wxss` + `.json` | `navigationBarTitleText` + `usingComponents` | 4 files required |
| **Component** | `.ts` + `.wxml` + `.wxss` + `.json` | `"component": true` + `usingComponents` | 4 files required |
| **Store** | `.ts` | — | Single file or split sub-stores |
| **Service** | `.ts` | — | Function exports, supports `async/await` |

> **Rule:** TS is the only allowed scripting language. Using `.js` for pages/components/stores/services is prohibited.

#### TypeScript Typings (`typings/`) — Template vs. Auto-generated

The `typings/` directory holds two categories of declaration files with **different origins**. Do not hand-author or commit-review the two the same way:

| File(s) | Origin | Treat as | Action |
|---------|--------|----------|--------|
| `typings/types/**` (e.g. `types/wx/lib.wx.api.d.ts`, `lib.wx.app.d.ts`, …) | **Auto-generated** by the WeChat DevTools / `miniprogram-api-typings` npm package. Vendored, ~23k lines, Tencent copyright header. | **Generated artifact** | Do NOT write or edit by hand. Regenerate from the toolchain; treat like `node_modules`. |
| `typings/index.d.ts` (+ any project-specific `*.d.ts`) | **Hand-written project template** | **Source template** | Author and maintain by hand. Small, project-specific ambient types. |

**Recommendation: generate, do not template, the `wx` API typings.** Two supported ways to obtain `typings/types/**`:

1. **DevTools scaffold (default):** the "TypeScript" starter template ships `typings/types/**` prewired; `tsconfig.json` points `typeRoots` at `./typings`. This is what the official quickstart uses.
2. **npm package (preferred for reproducible builds):** add `miniprogram-api-typings` to `devDependencies` and point `tsconfig.json` at it:

```jsonc
// tsconfig.json
{
  "compilerOptions": {
    // Either vendor under ./typings (DevTools scaffold):
    "typeRoots": ["./typings"]
    // …or resolve from npm (reproducible, no vendored 23k-line files):
    // "typeRoots": ["./node_modules/miniprogram-api-typings", "./node_modules/@types"]
  }
}
```

> **This skill only templates `typings/index.d.ts`** (project ambient types — e.g. `IAppOption`, mobx store-binding augmentations). The `typings/types/**` tree is an auto-generated dependency: pull it from the DevTools scaffold or the npm package, never write it by hand. When using the npm route you may omit `typings/types/**` from version control entirely.

The hand-written `typings/index.d.ts` template:

```typescript
/// <reference path="./types/index.d.ts" />

// Global app option type consumed by App<IAppOption>({ ... }) in app.ts.
interface IAppOption {
  globalData: {
    userInfo?: WechatMiniprogram.UserInfo
  }
  // Add project-wide ambient declarations here (never the wx.* API surface —
  // that comes from the generated typings/types/** tree).
}
```

---

### Step 3: Apply Coding Standards

See `references/rules.md` for the complete specification. Quick reference:

| Category | Rule |
|----------|------|
| **Language** | TS mandatory, `.js` prohibited |
| **Tags** | Forbid `div/span/img/a/p` → use `view/text/image/navigator/text` respectively |
| **Layout Units** | All `rpx` (750rpx base); only `border: 1px` is exempt |
| **Lifecycle** | Page must have `onLoad + onShow + onShareAppMessage` |
| | Component must have `attached + detached` (inside `lifetimes`) |
| **JSON Config** | Must include `navigationBarTitleText`, `navigationBarBackgroundColor`, `navigationBarTextStyle`, `enablePullDownRefresh`, `usingComponents` |
| **Vant Components** | Prefer Vant components (`van-button`/`van-cell`/`van-field`, etc.). Only hand-write when Vant doesn't meet requirements |
| **Store Binding** | Page uses `createStoreBindings`, Component uses `createComponentBindings`. Call `destroyStoreBindings` in `onUnload`/`detached` |
| **Component Abstraction** | Components receive data via `properties`, communicate upward via `triggerEvent`, never initiate data requests themselves |
| **Forbidden Syntax** | No `className`/`onClick`/JSX/`import React`/`export default`/`useState`/`useEffect` |

---

### Step 4: Generate Code

Generate code by referencing the appropriate template based on task type:

| Task Type | Template Reference |
|-----------|--------------------|
| Project initialization | `references/templates.md` → App config template; `examples/project.config.template.json` |
| New page | `references/templates.md` → Page template |
| New component | `references/templates.md` → Component template |
| New Store | `references/templates.md` → Store template |
| New Service | `references/templates.md` → Service template |
| .gitignore | `examples/gitignore.template` — copy to project root |
| Custom navigation bar | Copy `examples/navigation-bar/` verbatim (see `references/templates.md` → Navigation Bar Component for the contract) |
| Rendering engine (Skyline / WebView) | `references/templates.md` → App config "Skyline renderer" variant; read `references/rendering-engine.md` for when-to-switch + gotchas |
| Testing (unit / component) | Read `references/testing.md` for patterns; copy `examples/jest.config.template.js`, `examples/tsconfig.test.template.json`, `examples/test/*.template.ts` to project root |

#### Code Generation Rules

1. Copy template code directly to the target file, then modify variable/method names according to business requirements
2. **Pages** connect to Store via `storeBindings`, do not manage business data directly
3. **Components** get data from `properties`, communicate via `triggerEvent` to parent, never initiate API requests themselves
4. **Stores** own business data and async operations, wrap all state mutations with `action`
5. **Services** uniformly encapsulate API calls returning `Promise`; pages/components never call `wx.request` directly

---

### Step 5: Write Tests (Optional but Recommended)

For new features, bug fixes, or refactors, write tests to verify behavior and prevent regressions:

1. **Read the testing guide:** `references/testing.md` covers store/service/utils/component/page testing with Jest + `miniprogram-simulate`.
2. **Set up the test harness** (first time only): copy `examples/jest.config.template.js`, `examples/tsconfig.test.template.json`, and `examples/test/*.template.ts` to the project root; install `jest`, `@types/jest`, `ts-jest`, `jest-environment-jsdom`, `miniprogram-simulate`.
3. **Write tests:** co-locate test files under `*/tests/` subdirectories (e.g., `miniprogram/stores/tests/user.store.test.ts`).
4. **Configure build exclusion:** ensure `project.config.json` → `packOptions.ignore` excludes the `tests` folder (see `examples/project.config.template.json`).
5. **Run tests:** `npm test` before committing.

> **Testing layers:** Jest + `miniprogram-simulate` cover unit and component tests (fast, headless, run on every commit). For end-to-end (e2e) testing in a real/simulated WeChat environment, use the separate `playwright-e2e` skill.

---

### Step 6: Checklist

Confirm each item before delivery:

- [ ] All logic files use `.ts` extension (no `.js`)
- [ ] No `div/span/img/a/p` HTML tags present
- [ ] No `className`/`onClick`/JSX React/Vue syntax present
- [ ] All dimension units are `rpx` (except `border: 1px`)
- [ ] Page has `onLoad` + `onShow` + `onShareAppMessage`
- [ ] Component has `attached` + `detached` inside `lifetimes`
- [ ] JSON `navigationBarTitleText` contains an actual business title (not a placeholder or empty value)
- [ ] JSON `usingComponents` registers all required Vant components
- [ ] All store state-changing functions are wrapped with `action`
- [ ] `storeBindings.destroyStoreBindings()` is called in page `onUnload` or component `detached`
- [ ] All 4 files present (Page or Component), nothing omitted
- [ ] Tests written for new features / bug fixes (if applicable); `npm test` passes
- [ ] `project.config.json` → `packOptions.ignore` excludes `tests` folder (so test files don't ship in the production package)
