# 微信小程序原生开发规范细则

## 目录

- [TypeScript 强制规范](#typescript-强制规范)
- [Vant Weapp 使用规范](#vant-weapp-使用规范)
- [mobx-miniprogram 状态管理规范](#mobx-miniprogram-状态管理规范)
- [组件抽象原则](#组件抽象原则)
- [单位规范（rpx）](#单位规范rpx)
- [禁用标签完整映射表](#禁用标签完整映射表)
- [禁用语法：React / Vue 写法](#禁用语法react--vue-写法)
- [生命周期规范](#生命周期规范)
- [JSON 配置规范](#json-配置规范)
- [事件绑定规范](#事件绑定规范)
- [数据绑定规范](#数据绑定规范)
- [图片规范](#图片规范)
- [导航跳转规范](#导航跳转规范)
- [边界与例外](#边界与例外)

---

## TypeScript 强制规范

### 文件后缀

- **全部使用 `.ts`**，禁止 `.js`
- 类型定义文件使用 `.d.ts`（可选）

### project.config.json 配置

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

### 类型标注

- Page data 类型定义：

```typescript
interface PageData {
  list: Array<{ id: number; name: string }>
  isLoading: boolean
}

Page({
  data: {
    list: [] as Array<{ id: number; name: string }>,
    isLoading: true
  } satisfies PageData
})
```

- 事件处理函数必须声明参数类型：

```typescript
onTap(e: WechatMiniprogram.TouchEvent) { /* ... */ }
onInput(e: WechatMiniprogram.InputEvent) { /* ... */ }
onChange(e: WechatMiniprogram.CustomEvent) { /* ... */ }
```

- `setData` 使用索引签名更新数组项：

```typescript
this.setData({ [`list[${index}]`]: updatedItem })
```

### 导入风格

```typescript
// ✅ 正确：具名导入
import { createStoreBindings } from 'mobx-miniprogram-bindings'
import { observable, action } from 'mobx-miniprogram'

// ❌ 禁止：CommonJS 风格
// const { store } = require('../../stores/index')
```

---

## Vant Weapp 使用规范

### 组件注册

**全局注册**（推荐）—— 在 `app.json` 的 `usingComponents` 中注册常用 Vant 组件：

```json
{
  "usingComponents": {
    "van-button": "@vant/weapp/button/index",
    "van-cell": "@vant/weapp/cell/index",
    "van-cell-group": "@vant/weapp/cell-group/index",
    "van-field": "@vant/weapp/field/index",
    "van-loading": "@vant/weapp/loading/index",
    "van-toast": "@vant/weapp/toast/index",
    "van-dialog": "@vant/weapp/dialog/index",
    "van-nav-bar": "@vant/weapp/nav-bar/index",
    "van-icon": "@vant/weapp/icon/index",
    "van-tag": "@vant/weapp/tag/index",
    "van-popup": "@vant/weapp/popup/index"
  }
}
```

**局部注册** —— 当页面使用非常用 Vant 组件时，在对应 `.json` 中注册：

```json
{
  "usingComponents": {
    "van-swipe-cell": "@vant/weapp/swipe-cell/index",
    "van-stepper": "@vant/weapp/stepper/index"
  }
}
```

### 使用原则

| 原则 | 说明 |
|------|------|
| **优先使用** | 任何通用 UI 元素（按钮、输入框、单元格、弹出层、图标等）优先用 Vant 组件 |
| **自定义样式** | 通过 Vant 的 CSS 变量覆盖主题，而非直接手写组件样式 |
| **避免混用** | 同一页面内不要部分用 Vant 部分手写同类组件 |
| **手写例外** | 仅当 Vant 无对应组件或性能敏感（如长列表 item）时才手写 |

### Vant 组件书写示例

```xml
<van-cell-group>
  <van-cell
    wx:for="{{list}}"
    wx:key="id"
    title="{{item.name}}"
    label="{{item.desc}}"
    is-link
    data-id="{{item.id}}"
    bind:click="onTapItem"
  />
</van-cell-group>

<van-field
  value="{{keyword}}"
  placeholder="请输入关键词"
  bind:change="onKeywordChange"
  clearable
/>

<van-button type="primary" bind:click="onSubmit" loading="{{submitting}}">
  提交
</van-button>

<van-loading custom-class="page-loading" size="48rpx" />
```

### Vant 主题定制

在 `app.wxss` 中覆盖 CSS 变量：

```css
page {
  --van-primary-color: #07c160;
  --van-cell-font-size: 30rpx;
  --van-cell-vertical-padding: 24rpx;
  --van-field-label-width: 120rpx;
  --van-button-primary-color: #07c160;
}
```

---

## mobx-miniprogram 状态管理规范

### Store 结构约定

```
stores/
├── index.ts          # 合并导出所有 store
├── user.store.ts     # 用户模块 store
└── list.store.ts     # 列表模块 store
```

### 创建 Store

```typescript
import { observable, action } from 'mobx-miniprogram'

export const listStore = observable({
  // --- observable state ---
  list: [] as Array<{ id: number; name: string }>,
  isLoading: false,
  page: 1,
  hasMore: true,

  // --- computed（只读 getter） ---
  get listCount() {
    return this.list.length
  },

  // --- actions（必须用 action 包装） ---
  fetchList: action(async function (this: typeof listStore) {
    this.isLoading = true
    try {
      const res = await apiGetList()
      this.list = res
    } catch (e) {
      wx.showToast({ title: '加载失败', icon: 'error' })
    } finally {
      this.isLoading = false
    }
  }),

  resetList: action(function (this: typeof listStore) {
    this.list = []
    this.page = 1
    this.hasMore = true
  })
})
```

> **规则：** 所有修改 observable 数据的函数必须用 `action` 包装，否则 mobx 会在开发模式下发出警告。

### 在 Page 中绑定 Store

```typescript
import { createStoreBindings } from 'mobx-miniprogram-bindings'
import { listStore } from '../../stores/list.store'

Page({
  onLoad() {
    this.storeBindings = createStoreBindings(this, {
      store: listStore,
      fields: ['list', 'isLoading', 'listCount'],
      actions: ['fetchList', 'resetList']
    })
  },
  onShow() {
    this.fetchList()
  },
  onUnload() {
    this.storeBindings.destroyStoreBindings()  // 必须清理
  }
})
```

### 在 Component 中绑定 Store

```typescript
import { createComponentBindings } from 'mobx-miniprogram-bindings'
import { listStore } from '../../stores/list.store'

Component({
  lifetimes: {
    attached() {
      this.storeBindings = createComponentBindings(this, {
        store: listStore,
        fields: ['list', 'isLoading'],
        actions: ['fetchList']
      })
    },
    detached() {
      this.storeBindings.destroyStoreBindings()  // 必须清理
    }
  }
})
```

### 绑定规则

| 场景 | 使用函数 | 清理方法 |
|------|---------|---------|
| Page | `createStoreBindings` | `onUnload` 中调用 `destroyStoreBindings` |
| Component | `createComponentBindings` | `detached` 中调用 `destroyStoreBindings` |

> **注意：** 如果不调用 `destroyStoreBindings`，store 会持续持有页面/组件引用，导致内存泄漏。

---

## 组件抽象原则

### 核心原则

**组件 = properties + triggerEvent + 自身展示逻辑**

- **不自发请求数据** —— 数据由父级页面通过 `properties` 传入
- **不自发跳转** —— 需要跳转时通过 `triggerEvent` 通知父级
- **不直接操作 store**（可选场景）—— 优先由父级页面注入数据
- **纯展示组件可无 store 绑定** —— 仅道具驱动，更易复用

### 组件通信架构

```
Page（绑定 store，获取数据）
  │
  │  通过 WXML 属性传递数据
  ▼
Component（通过 properties 接收）
  │
  │  通过 triggerEvent 通知父级
  ▼
Page（处理事件，调用 store actions）
```

### 组件定义模板

```typescript
// components/my-component/my-component.ts
Component({
  properties: {
    list: {
      type: Array,
      value: [] as Array<{ id: number; name: string }>
    },
    title: { type: String, value: '' },
    loading: { type: Boolean, value: false }
  },

  methods: {
    onItemTap(e: WechatMiniprogram.TouchEvent) {
      const { id } = e.currentTarget.dataset
      // 仅通知父级，不自发跳转
      this.triggerEvent('itemtap', { id })
    },

    onActionTap() {
      this.triggerEvent('action', { value: this.data.title })
    }
  }
})
```

### 组件使用示例

```xml
<!-- pages/index/index.wxml -->
<my-component
  list="{{list}}"
  title="列表"
  loading="{{isLoading}}"
  bind:itemtap="onChildItemTap"
  bind:action="onChildAction"
/>
```

```typescript
// pages/index/index.ts
Page({
  // ...
  onChildItemTap(e: WechatMiniprogram.CustomEvent) {
    const { id } = e.detail
    wx.navigateTo({ url: `/pages/detail/index?id=${id}` })
  },
  onChildAction(e: WechatMiniprogram.CustomEvent) {
    this.someAction(e.detail.value)
  }
})
```

### 抽象层级示意图

```
┌──────────────────────────────────┐
│  pages/          （页面层）        │
│  ├── 绑定 store，获取业务数据      │
│  ├── 组合组件，向组件传入数据       │
│  └── 接收组件事件，处理导航/交互     │
├──────────────────────────────────┤
│  components/     （组件层）        │
│  ├── 通过 properties 接收数据      │
│  ├── 封装 UI 展示逻辑              │
│  └── 通过 triggerEvent 通知父级    │
├──────────────────────────────────┤
│  stores/         （数据层）        │
│  ├── 定义 observable 状态         │
│  ├── 封装业务逻辑 action           │
│  └── 调用 services 发起 API 请求   │
├──────────────────────────────────┤
│  services/       （网络层）        │
│  └── 封装 wx.request，返回 Promise │
└──────────────────────────────────┘
```

---

## 单位规范（rpx）

基准：iPhone 6（750px 物理宽度），设计稿 1px = 1rpx。

**必须用 `rpx` 的场景**

- 宽度、高度、内外边距
- 字体大小、行高
- 圆角、图标尺寸
- `border-radius`

**允许用 `px` 的例外**

- `border: 1px solid #eee`（hairline 细线，用 rpx 在高清屏会变粗）

**允许用 `%` 的例外**

- 全屏容器：`width: 100%`、`height: 100%`、`min-height: 100vh`

**禁止使用**

- `rem`（小程序根字体不可靠）
- `em`（相对父级，行为不稳定）
- `vw` / `vh`（仅 `100vh` 用于全屏背景时例外）

---

## 禁用标签完整映射表

| 禁止（HTML / Web） | 必须替换为（小程序原生） | 说明 |
| :--- | :--- | :--- |
| `<div>` `<section>` `<article>` `<main>` `<header>` `<footer>` | `<view>` | 通用容器 |
| `<span>` `<i>` `<em>` `<strong>` `<b>` `<label>` | `<text>` | 行内文本；只有 `text` 标签内的文字可被长按选中 |
| `<p>` | `<view>` 或 `<text>` | 段落文本 |
| `<img>` | `<image>` | 图片；需设置 `mode` 属性控制裁剪方式 |
| `<a>` `<link>` | `<navigator>` | 页面跳转 |
| `<input type="button">` `<button type="...">` | `<button>` | 按钮；open-type 支持授权/分享/客服等 |
| `<ul>` `<ol>` `<li>` | `<view>` + `wx:for` | 列表 |
| `<form>` | `<form>` ✅ | 小程序有原生 `form` 组件，此处可以保留 |
| `<textarea>` | `<textarea>` ✅ | 小程序有原生 `textarea`，可以保留 |
| `<select>` | `<picker>` | 下拉选择 |
| `<video>` | `<video>` ✅ | 小程序有原生 `video`，可以保留 |
| `<audio>` | 使用 `wx.createInnerAudioContext()` | 用 API 控制，不用标签 |

**Vant 组件的使用不影响此映射** —— Vant 组件内部已经使用了原生标签，只需确保 WXML 中不使用 HTML 标签即可。

---

## 禁用语法：React / Vue 写法

以下写法在小程序中无效，遇到必须转换：

| 禁止（React / Vue） | 替换为（小程序原生） |
| :--- | :--- |
| `className="foo"` | `class="foo"` |
| `onClick={handler}` | `bind:tap="handler"` |
| `onChange={handler}` | `bind:input="handler"` 或 `bind:change="handler"` |
| `style={{ color: 'red' }}` | `style="color: red;"` 或 `wxss` 类 |
| `{condition && <View />}` | `wx:if="{{condition}}"` |
| `{list.map(item => ...)}` | `wx:for="{{list}}" wx:key="id"` |
| `import React from 'react'` | 删除 |
| `export default function Page()` | `Page({ ... })` |
| `useState` / `useEffect` | `data` + `setData` / 生命周期方法 |
| `props.xxx` | `this.properties.xxx` 或 `this.data.xxx` |
| `this.setState({ })` | `this.setData({ })` |

---

## 生命周期规范

### Page

```typescript
// 必须实现
onLoad(options: Record<string, string>)  // 接收路由参数、初始化 store bindings
onShow()                                 // 每次显示时刷新数据
onShareAppMessage()                      // 防止页面无法被转发分享

// 建议实现
onUnload()                               // 清理 storeBindings、定时器

// 按需实现
onPullDownRefresh()                      // 需在 JSON 中开启 enablePullDownRefresh: true
onReachBottom()                          // 上拉加载更多
onPageScroll()                           // 慎用，频繁触发，避免在内部执行 setData
```

### Component

```typescript
// lifetimes - 必须实现
lifetimes.attached()   // 进入节点树，初始化 store bindings 和数据
lifetimes.detached()   // 离开节点树，调用 destroyStoreBindings，清理定时器和事件监听

// lifetimes - 按需实现
lifetimes.created()    // 组件实例刚创建，不能访问 DOM
pageLifetimes.show()   // 所在页面被展示
pageLifetimes.hide()   // 所在页面被隐藏
```

---

## JSON 配置规范

### 页面 JSON 最小配置

```json
{
  "navigationBarTitleText": "页面标题",
  "navigationBarBackgroundColor": "#ffffff",
  "navigationBarTextStyle": "black",
  "enablePullDownRefresh": false,
  "usingComponents": {}
}
```

### 常用扩展字段

```json
{
  "backgroundTextStyle": "light",
  "backgroundColor": "#f5f5f5",
  "disableScroll": false,
  "onReachBottomDistance": 50
}
```

### 组件 JSON 必须字段

```json
{
  "component": true,
  "usingComponents": {}
}
```

**规则**：
- `navigationBarTitleText` 不能为 `""` 空字符串或留占位注释，必须填写实际业务标题
- `usingComponents` 即使为空也必须保留该字段
- `navigationBarTextStyle` 只接受 `"black"` 或 `"white"`（对应导航栏文字颜色）
- 使用了 Vant 组件的页面，需在 `usingComponents` 中注册（或通过全局 `app.json` 注册）

---

## 事件绑定规范

| 用途 | 写法 | 说明 |
| :--- | :--- | :--- |
| 普通点击 | `bind:tap="handler"` | 事件会冒泡 |
| 阻止冒泡的点击 | `catch:tap="handler"` | 阻止事件向上冒泡 |
| 输入事件 | `bind:input="handler"` 或 Vant `bind:change` | 实时输入 |
| 表单提交 | `bind:submit="handler"` | 配合 `<form>` 使用 |
| 自定义组件事件 | `bind:customEvent="handler"` | 组件 triggerEvent 触发 |
| Vant 组件事件 | `bind:click` / `bind:change` / `bind:confirm` | 按 Vant 文档使用 |

事件处理函数接收 `WechatMiniprogram.TouchEvent` 参数，通过 `e.currentTarget.dataset` 获取数据：

```xml
<van-cell data-id="{{item.id}}" bind:click="onTap" />
```

```typescript
onTap(e: WechatMiniprogram.TouchEvent) {
  const { id } = e.currentTarget.dataset
}
```

对于 Vant 组件的 `CustomEvent`，通过 `e.detail` 获取数据：

```typescript
onFieldChange(e: WechatMiniprogram.CustomEvent) {
  const value = e.detail  // Vant Field 的 change 事件直接返回输入值
}
```

---

## 数据绑定规范

- 变量用双大括号：`{{variable}}`
- 属性绑定：`class="item {{active ? 'active' : ''}}"`
- 禁止模板字符串：`` `:path/${id}` `` 应改为 `'/path/' + id`
- `wx:for` 必须同时设置 `wx:key`，优先用唯一字段（如 `id`），次选 `index`
- `wx:for` 默认变量名为 `item`，嵌套循环必须用 `wx:for-item` 自定义以避免命名冲突：

```xml
<view wx:for="{{groups}}" wx:key="id" wx:for-item="group">
  <view wx:for="{{group.items}}" wx:key="id" wx:for-item="item">
    <text>{{item.name}}</text>
  </view>
</view>
```

- Vant 组件的数据绑定方式相同：

```xml
<van-field value="{{keyword}}" data-index="{{index}}" bind:change="onChange" />
```

---

## 图片规范

- 使用 `<image>` 组件，必须显式设置 `mode`：

| mode | 效果 |
| :--- | :--- |
| `aspectFill` | 等比裁剪填满（最常用）|
| `aspectFit` | 等比缩放不裁剪 |
| `widthFix` | 宽度固定，高度自适应 |
| `scaleToFill` | 拉伸填满（变形） |

- 建议添加 `lazy-load` 属性开启懒加载：`<image lazy-load src="{{url}}" mode="aspectFill" />`
- 必须设置宽高，否则默认 `320×240rpx` 会导致布局异常

---

## 导航跳转规范

| 场景 | 方法 | 说明 |
| :--- | :--- | :--- |
| 普通跳转（可返回） | `wx.navigateTo` | 保留当前页入栈 |
| 跳转并替换当前页 | `wx.redirectTo` | 不可返回 |
| 跳转到 tabBar 页 | `wx.switchTab` | 只能跳 tabBar |
| 返回上一页 | `wx.navigateBack` | `delta` 控制返回层数 |
| 关闭所有页跳转 | `wx.reLaunch` | 清空页面栈 |

WXML 内跳转用 `<navigator>`：

```xml
<navigator url="/pages/detail/index?id={{item.id}}" hover-class="nav-hover">
  <text>查看详情</text>
</navigator>
```

---

## 边界与例外

### 允许使用 `1px` 的场景

细线边框在高清屏上用 `rpx` 会显示为 `2rpx`，使用 `1px` 更精确：

```css
.divider {
  border-bottom: 1px solid #eeeeee;
}
```

### 全屏布局允许 `%` 和 `vh`

```css
.full-page {
  width: 100%;
  min-height: 100vh;
}
```

### `setData` 性能注意事项

- 不要在 `onPageScroll` 内频繁调用 `setData`
- 不要 `setData` 整个大数组，只更新变化的字段：

```typescript
// 不好
this.setData({ list: newList })

// 好（只更新某一项）
this.setData({ [`list[${index}].read`]: true })
```

### 条件渲染 vs 隐藏

- `wx:if`：条件为 `false` 时从 DOM 中移除，适合初始不渲染的模块
- `hidden`：条件为 `true` 时用 `display:none` 隐藏，适合频繁切换显示状态的元素
