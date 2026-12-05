# 渲染引擎：Skyline vs. WebView

微信小程序可以使用两种引擎之一渲染页面。本文档涵盖如何切换、何时选择哪种引擎，以及使选择不仅仅是配置切换的行为差异。

## 目录

- [两种引擎](#两种引擎)
- [如何切换](#如何切换)
  - [全局启用 Skyline](#全局启用-skyline)
  - [逐页启用 Skyline](#逐页启用-skyline)
  - [回退到 WebView](#回退到-webview)
- [rendererOptions.skyline 字段](#rendereroptionsskyline-字段)
- [何时选择哪种引擎](#何时选择哪种引擎)
- [迁移注意事项（WebView → Skyline）](#迁移注意事项webview--skyline)
- [与本技能约定的交互](#与本技能约定的交互)

---

## 两种引擎

| | **WebView**（默认） | **Skyline** |
|---|---|---|
| 渲染方式 | 每个页面在其自己的 WebView 中运行（HTML/CSS 引擎） | 专用原生渲染器，运行在独立线程上 |
| 优势 | 最大兼容性；每个组件和 CSS 特性都可工作 | 更流畅的动画、60fps 滚动、更低内存、原生手势系统 |
| 代价 | 每个页面更重的 WebView，复杂滚动/动画卡顿 | 组件/CSS 表面更窄；部分库尚未兼容 |
| 基础库 | 所有版本 | 需要 ≥ 3.0.0 且 `"componentFramework": "glass-easel"` |

Skyline 是 opt-in 的。在添加以下 `renderer` 配置之前，项目保持使用 WebView。

---

## 如何切换

### 全局启用 Skyline

添加到 `app.json`。Skyline 需要 glass-easel 组件框架，并且实际上需要自定义导航（`navigationStyle: "custom"`），因为 Skyline 不绘制原生标题栏。

```json
{
  "renderer": "skyline",
  "rendererOptions": {
    "skyline": {
      "defaultDisplayBlock": true,
      "defaultContentBox": true,
      "tagNameStyleIsolation": "legacy",
      "disableABTest": true,
      "sdkVersionBegin": "3.0.0",
      "sdkVersionEnd": "15.255.255"
    }
  },
  "componentFramework": "glass-easel",
  "window": {
    "navigationStyle": "custom"
  },
  "lazyCodeLoading": "requiredComponents"
}
```

> 将此与 `navigation-bar` 组件（参见 `templates.md` → Navigation Bar Component）配对使用，因为 `navigationStyle: "custom"` 移除了每个页面上的原生导航栏。

### 逐页启用 Skyline

为了渐进式迁移，可以在单个页面上启用 Skyline，而非全局启用。在**页面** `.json` 中设置 renderer（保持 `app.json` 为默认值）：

```json
{
  "renderer": "skyline",
  "componentFramework": "glass-easel",
  "navigationStyle": "custom",
  "disableScroll": true
}
```

这允许你一次转换一个页面，其余页面在验证之前保持使用 WebView。`disableScroll: true` 在 Skyline 页面上很常见，因为滚动预期在 `scroll-view` 内进行，而非在页面根节点上。

### 回退到 WebView

移除 `renderer` 和 `rendererOptions` 键（以及如果仅为 Skyline 添加的 `componentFramework`）。缺少 `renderer` 即表示 WebView。不存在 `"renderer": "webview"` 的值可设置 —— 默认是隐式的。

---

## rendererOptions.skyline 字段

| 字段 | 典型值 | 含义 |
|-------|-------|------|
| `defaultDisplayBlock` | `true` | 使 `display: block` 成为 view 的默认值，匹配 WebView 流式布局。迁移期间开启可减少布局意外。 |
| `defaultContentBox` | `true` | 使用 `box-sizing: content-box` 作为默认值（WebView 兼容）。许多项目转而直接在 WXSS 中显式设置 `box-sizing: border-box`。 |
| `tagNameStyleIsolation` | `"legacy"` | 保留旧的标签名样式隔离行为，使现有选择器继续工作。 |
| `disableABTest` | `true` | 固定渲染行为；不让 A/B 实验改变 Skyline 运行时。 |
| `sdkVersionBegin` | `"3.0.0"` | 接收 Skyline 渲染器的最低基础库版本（Skyline 的最低要求）。 |
| `sdkVersionEnd` | `"15.255.255"` | 覆盖的最高基础库版本 —— 开放的上限。 |

`sdkVersionBegin`/`sdkVersionEnd` 对限制了哪些客户端基础库版本使用 Skyline 渲染；旧版本客户端自动回退到 WebView。

---

## 何时选择哪种引擎

**优先选择 Skyline 当：**

- UI 动画或手势密集（可拖拽面板、视差效果、共享元素过渡、复杂 `scroll-view` 交互）。
- 希望获得原生品质的 60fps 滚动和长列表上的更低内存。
- 项目目标基础库 ≥ 3.0.0 且可以使用自定义导航。

**保持使用 WebView 当：**

- 依赖 Skyline 尚未支持的组件或 CSS 特性（切换前针对当前版本验证每一项）。
- 第三方 UI 库（包括部分 Vant Weapp 组件）尚未针对你的版本在 Skyline 上验证。
- 需要最广泛的设备/基础库兼容性且最少测试量。

不确定时，**从 WebView 开始**，按页面逐步迁移热点页面到 Skyline。

---

## 迁移注意事项（WebView → Skyline）

切换渲染引擎并非纯粹的加法 —— 有些事情行为不同：

1. **布局默认值不同。** Skyline 的盒模型和默认 `display` 与 WebView 不完全相同。上述 `defaultDisplayBlock` / `defaultContentBox` 可缓解此问题，但切换后仍需审查 flex 容器和尺寸。
2. **WXSS 子集。** Skyline 支持的 CSS 表面比 WebView 引擎更窄。部分选择器/属性静默无效。需逐页面视觉验证。
3. **组件兼容性。** 并非所有原生组件和 Vant Weapp 组件都能在 Skyline 上渲染。验证每个页面使用的具体组件。
4. **自定义导航成为强制。** 原生导航栏不绘制，因此页面需要 `navigation-bar` 组件和 `navigationStyle: "custom"`。
5. **滚动模型。** 页面级滚动通常转移到显式的 `scroll-view` 中；页面上设置 `disableScroll: true` 很常见。

由于第 1–3 点，将 WebView→Skyline 的切换视为需要重新测试整个应用（或迁移的页面）的变更，而非可以盲目提交的配置编辑。

---

## 与本技能约定的交互

- **rpx 规则不变。** Skyline 仍使用 750rpx 基准；保持所有尺寸使用 `rpx`（`navigation-bar` 的 `px` 例外仍适用于原生导航栏）。
- **自定义导航配对。** Skyline 全局启用意味着需要自定义 `navigation-bar`（参见 `templates.md`）。两个更改通常一起进行。
- **app.json 变体。** `templates.md` → App 配置包含可直接使用的"Skyline（全局）"和默认 WebView `app.json` 变体；将这些作为起点，并参考本文档了解理由和注意事项。