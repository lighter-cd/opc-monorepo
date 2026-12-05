# WeChat Mini Program Native Development Specification

## Table of Contents

- [TypeScript Mandatory Rules](#typescript-mandatory-rules)
- [Vant Weapp Usage](#vant-weapp-usage)
- [mobx-miniprogram State Management](#mobx-miniprogram-state-management)
- [Component Abstraction Principles](#component-abstraction-principles)
- [Unit Specification (rpx)](#unit-specification-rpx)
- [Forbidden Tag Mapping](#forbidden-tag-mapping)
- [Forbidden Syntax: React / Vue Patterns](#forbidden-syntax-react--vue-patterns)
- [Lifecycle Specification](#lifecycle-specification)
- [JSON Configuration](#json-configuration)
- [Event Binding](#event-binding)
- [Data Binding](#data-binding)
- [Image Specification](#image-specification)
- [Navigation](#navigation)
- [Edge Cases and Exceptions](#edge-cases-and-exceptions)

---

## TypeScript Mandatory Rules

### File Extensions

- **Use `.ts` exclusively**, `.js` is prohibited
- Type definition files use `.d.ts` (optional)

### project.config.json Configuration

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

### Type Annotations

- Page data type definition:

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

- Event handlers must declare parameter types:

```typescript
onTap(e: WechatMiniprogram.TouchEvent) { /* ... */ }
onInput(e: WechatMiniprogram.InputEvent) { /* ... */ }
onChange(e: WechatMiniprogram.CustomEvent) { /* ... */ }
```

- Use index signatures with `setData` to update array items:

```typescript
this.setData({ [`list[${index}]`]: updatedItem })
```

### Import Style

```typescript
// ✅ Correct: named imports
import { createStoreBindings } from 'mobx-miniprogram-bindings'
import { observable, action } from 'mobx-miniprogram'

// ❌ Forbidden: CommonJS style
// const { store } = require('../../stores/index')
```

---

## Vant Weapp Usage

### Component Registration

**Global registration** (recommended) — register commonly used Vant components in `app.json`'s `usingComponents`:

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

**Local registration** — register uncommon Vant components in the page's `.json`:

```json
{
  "usingComponents": {
    "van-swipe-cell": "@vant/weapp/swipe-cell/index",
    "van-stepper": "@vant/weapp/stepper/index"
  }
}
```

### Usage Principles

| Principle | Description |
|-----------|-------------|
| **Prefer Vant** | Use Vant components for all common UI elements (buttons, inputs, cells, popups, icons, etc.) |
| **Custom styling** | Override Vant themes via CSS variables instead of hand-writing component styles |
| **Avoid mixing** | Don't mix Vant and hand-written components of the same type on one page |
| **Hand-write exceptions** | Only hand-write when Vant has no matching component or in performance-sensitive scenarios (e.g., long list items) |

### Vant Component Examples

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
  placeholder="Please enter keyword"
  bind:change="onKeywordChange"
  clearable
/>

<van-button type="primary" bind:click="onSubmit" loading="{{submitting}}">
  Submit
</van-button>

<van-loading custom-class="page-loading" size="48rpx" />
```

### Vant Theme Customization

Override CSS variables in `app.wxss`:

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

## mobx-miniprogram State Management

### Store Structure Convention

```
stores/
├── index.ts          # Re-exports all stores
├── user.store.ts     # User module store
└── list.store.ts     # List module store
```

### Creating a Store

```typescript
import { observable, action } from 'mobx-miniprogram'

export const listStore = observable({
  // --- observable state ---
  list: [] as Array<{ id: number; name: string }>,
  isLoading: false,
  page: 1,
  hasMore: true,

  // --- computed (read-only getter) ---
  get listCount() {
    return this.list.length
  },

  // --- actions (must be wrapped with action) ---
  fetchList: action(async function (this: typeof listStore) {
    this.isLoading = true
    try {
      const res = await apiGetList()
      this.list = res
    } catch (e) {
      wx.showToast({ title: 'Failed to load', icon: 'error' })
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

> **Rule:** All functions that modify observable data must be wrapped with `action`, otherwise mobx will emit warnings in development mode.

### Binding Store in Page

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
    this.storeBindings.destroyStoreBindings()  // must clean up
  }
})
```

### Binding Store in Component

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
      this.storeBindings.destroyStoreBindings()  // must clean up
    }
  }
})
```

### Binding Rules

| Scenario | Function | Cleanup |
|----------|----------|---------|
| Page | `createStoreBindings` | Call `destroyStoreBindings` in `onUnload` |
| Component | `createComponentBindings` | Call `destroyStoreBindings` in `detached` |

> **Note:** Failing to call `destroyStoreBindings` causes the store to retain references to the page/component, leading to memory leaks.

---

## Component Abstraction Principles

### Core Principles

**Component = properties + triggerEvent + self-contained display logic**

- **Never initiate data requests** — data is passed in by the parent page via `properties`
- **Never initiate navigation** — use `triggerEvent` to notify the parent when navigation is needed
- **Do not directly manipulate stores** (optional) — prefer data injection from the parent page
- **Pure display components can skip store binding** — prop-driven, easier to reuse

### Component Communication Architecture

```
Page (binds store, fetches data)
  │
  │  Passes data via WXML attributes
  ▼
Component (receives via properties)
  │
  │  Notifies parent via triggerEvent
  ▼
Page (handles events, calls store actions)
```

### Component Definition Template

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
      // Only notify parent, never navigate directly
      this.triggerEvent('itemtap', { id })
    },

    onActionTap() {
      this.triggerEvent('action', { value: this.data.title })
    }
  }
})
```

### Component Usage Example

```xml
<!-- pages/index/index.wxml -->
<my-component
  list="{{list}}"
  title="List"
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

### Abstraction Layer Diagram

```
┌──────────────────────────────────┐
│  pages/          (Presentation)   │
│  ├── binds store, gets data       │
│  ├── composes components          │
│  └── handles events, navigation   │
├──────────────────────────────────┤
│  components/     (UI Layer)       │
│  ├── receives data via properties │
│  ├── encapsulates display logic   │
│  └── notifies parent via events   │
├──────────────────────────────────┤
│  stores/         (Data Layer)     │
│  ├── defines observable state     │
│  ├── encapsulates business logic  │
│  └── calls services for APIs      │
├──────────────────────────────────┤
│  services/       (Network Layer)  │
│  └── wraps wx.request → Promise   │
└──────────────────────────────────┘
```

---

## Unit Specification (rpx)

Base: iPhone 6 (750px physical width), 1px on design = 1rpx.

**Must use `rpx` for**

- Width, height, padding, margin
- Font size, line height
- Border radius, icon dimensions
- `border-radius`

**Exceptions allowing `px`**

- `border: 1px solid #eee` (hairline border; rpx would make it thicker on HD screens)

**Exceptions allowing `%`**

- Full-screen containers: `width: 100%`, `height: 100%`, `min-height: 100vh`

**Forbidden**

- `rem` (Mini Program root font-size is unreliable)
- `em` (relative to parent, behavior is unstable)
- `vw` / `vh` (except `100vh` for full-screen backgrounds)

---

## Forbidden Tag Mapping

| Forbidden (HTML / Web) | Must Replace With (Mini Program Native) | Description |
| :--- | :--- | :--- |
| `<div>` `<section>` `<article>` `<main>` `<header>` `<footer>` | `<view>` | Generic container |
| `<span>` `<i>` `<em>` `<strong>` `<b>` `<label>` | `<text>` | Inline text; only text inside `<text>` can be long-pressed to select |
| `<p>` | `<view>` or `<text>` | Paragraph text |
| `<img>` | `<image>` | Image; must set `mode` attribute to control cropping |
| `<a>` `<link>` | `<navigator>` | Page navigation |
| `<input type="button">` `<button type="...">` | `<button>` | Button; open-type supports auth/share/customer service |
| `<ul>` `<ol>` `<li>` | `<view>` + `wx:for` | Lists |
| `<form>` | `<form>` ✅ | Mini Program has native `form`, can keep |
| `<textarea>` | `<textarea>` ✅ | Mini Program has native `textarea`, can keep |
| `<select>` | `<picker>` | Dropdown selection |
| `<video>` | `<video>` ✅ | Mini Program has native `video`, can keep |
| `<audio>` | Use `wx.createInnerAudioContext()` | Control via API, no tag needed |

**Using Vant components does not affect this mapping** — Vant components already use native tags internally; just ensure your WXML doesn't contain HTML tags.

---

## Forbidden Syntax: React / Vue Patterns

The following patterns are invalid in Mini Programs; convert when encountered:

| Forbidden (React / Vue) | Replace With (Mini Program Native) |
| :--- | :--- |
| `className="foo"` | `class="foo"` |
| `onClick={handler}` | `bind:tap="handler"` |
| `onChange={handler}` | `bind:input="handler"` or `bind:change="handler"` |
| `style={{ color: 'red' }}` | `style="color: red;"` or WXSS class |
| `{condition && <View />}` | `wx:if="{{condition}}"` |
| `{list.map(item => ...)}` | `wx:for="{{list}}" wx:key="id"` |
| `import React from 'react'` | Remove |
| `export default function Page()` | `Page({ ... })` |
| `useState` / `useEffect` | `data` + `setData` / lifecycle methods |
| `props.xxx` | `this.properties.xxx` or `this.data.xxx` |
| `this.setState({ })` | `this.setData({ })` |

---

## Lifecycle Specification

### Page

```typescript
// Mandatory
onLoad(options: Record<string, string>)  // Receive route params, init store bindings
onShow()                                 // Refresh data each time page is shown
onShareAppMessage()                      // Ensure page can be shared

// Recommended
onUnload()                               // Clean up storeBindings, timers

// On-demand
onPullDownRefresh()                      // Must enable enablePullDownRefresh: true in JSON
onReachBottom()                          // Load more on scroll to bottom
onPageScroll()                           // Use sparingly; frequent, avoid setData inside
```

### Component

```typescript
// lifetimes - mandatory
lifetimes.attached()   // Enter node tree, init store bindings and data
lifetimes.detached()   // Leave node tree, call destroyStoreBindings, clean timers and listeners

// lifetimes - on-demand
lifetimes.created()    // Component instance just created, cannot access DOM
pageLifetimes.show()   // Parent page is shown
pageLifetimes.hide()   // Parent page is hidden
```

---

## JSON Configuration

### Page JSON Minimum Configuration

```json
{
  "navigationBarTitleText": "Page Title",
  "navigationBarBackgroundColor": "#ffffff",
  "navigationBarTextStyle": "black",
  "enablePullDownRefresh": false,
  "usingComponents": {}
}
```

### Common Extended Fields

```json
{
  "backgroundTextStyle": "light",
  "backgroundColor": "#f5f5f5",
  "disableScroll": false,
  "onReachBottomDistance": 50
}
```

### Component JSON Required Fields

```json
{
  "component": true,
  "usingComponents": {}
}
```

**Rules**:
- `navigationBarTitleText` must not be `""` empty string or a placeholder comment; must contain the actual business title
- `usingComponents` must be kept even if empty
- `navigationBarTextStyle` only accepts `"black"` or `"white"`
- Pages using Vant components must register them in `usingComponents` (or globally via `app.json`)

---

## Event Binding

| Use Case | Syntax | Notes |
| :--- | :--- | :--- |
| Normal click | `bind:tap="handler"` | Event bubbles |
| Stop propagation click | `catch:tap="handler"` | Prevents bubbling |
| Input event | `bind:input="handler"` or Vant `bind:change` | Real-time input |
| Form submit | `bind:submit="handler"` | Used with `<form>` |
| Custom component event | `bind:customEvent="handler"` | Triggered by component's triggerEvent |
| Vant component events | `bind:click` / `bind:change` / `bind:confirm` | Follow Vant documentation |

Event handlers receive `WechatMiniprogram.TouchEvent` parameters; access data via `e.currentTarget.dataset`:

```xml
<van-cell data-id="{{item.id}}" bind:click="onTap" />
```

```typescript
onTap(e: WechatMiniprogram.TouchEvent) {
  const { id } = e.currentTarget.dataset
}
```

For Vant component `CustomEvent`, access data via `e.detail`:

```typescript
onFieldChange(e: WechatMiniprogram.CustomEvent) {
  const value = e.detail  // Vant Field's change event returns the input value directly
}
```

---

## Data Binding

- Variables use double curly braces: `{{variable}}`
- Attribute binding: `class="item {{active ? 'active' : ''}}"`
- Template literals are forbidden: `` `:path/${id}` `` should be `'/path/' + id`
- `wx:for` must always include `wx:key`, prefer a unique field (e.g., `id`), fallback to `index`
- `wx:for` default variable name is `item`; nested loops must use `wx:for-item` to avoid naming conflicts:

```xml
<view wx:for="{{groups}}" wx:key="id" wx:for-item="group">
  <view wx:for="{{group.items}}" wx:key="id" wx:for-item="item">
    <text>{{item.name}}</text>
  </view>
</view>
```

- Vant component data binding works the same way:

```xml
<van-field value="{{keyword}}" data-index="{{index}}" bind:change="onChange" />
```

---

## Image Specification

- Use the `<image>` component, must explicitly set `mode`:

| mode | Effect |
| :--- | :--- |
| `aspectFill` | Aspect ratio crop to fill (most common) |
| `aspectFit` | Aspect ratio scale, no crop |
| `widthFix` | Fixed width, auto height |
| `scaleToFill` | Stretch to fill (distorts) |

- Recommended to add `lazy-load` attribute: `<image lazy-load src="{{url}}" mode="aspectFill" />`
- Must set width and height explicitly; otherwise the default `320×240rpx` will cause layout issues

---

## Navigation

| Scenario | Method | Notes |
| :--- | :--- | :--- |
| Normal navigation (can return) | `wx.navigateTo` | Pushes current page onto stack |
| Navigate and replace current | `wx.redirectTo` | Cannot return |
| Navigate to tabBar page | `wx.switchTab` | Only works for tabBar pages |
| Go back to previous page | `wx.navigateBack` | `delta` controls steps back |
| Close all and navigate | `wx.reLaunch` | Clears page stack |

Navigation inside WXML uses `<navigator>`:

```xml
<navigator url="/pages/detail/index?id={{item.id}}" hover-class="nav-hover">
  <text>View Details</text>
</navigator>
```

---

## Edge Cases and Exceptions

### Allowed Use of `1px`

On HD screens, using `rpx` for hairline borders would render at `2rpx`; `1px` is more precise:

```css
.divider {
  border-bottom: 1px solid #eeeeee;
}
```

### Full-screen Layout Allows `%` and `vh`

```css
.full-page {
  width: 100%;
  min-height: 100vh;
}
```

### `setData` Performance Considerations

- Do not call `setData` frequently inside `onPageScroll`
- Do not `setData` the entire large array; only update the changed field:

```typescript
// Bad
this.setData({ list: newList })

// Good (update only one item)
this.setData({ [`list[${index}].read`]: true })
```

### Conditional Rendering vs Hidden

- `wx:if`: removes from DOM when `false`, suitable for modules that don't render initially
- `hidden`: uses `display:none` when `true`, suitable for elements that toggle visibility frequently
