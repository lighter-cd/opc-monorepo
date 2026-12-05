# Code Templates

## Table of Contents

- [App Config Templates](#app-config-templates)
  - [app.ts](#appts)
  - [app.json](#appjson)
- [Page Templates](#page-templates)
  - [index.ts (with mobx store binding)](#pagets)
  - [index.wxml (with Vant Weapp)](#pagewxml)
  - [index.wxss](#pagewxss)
  - [index.json](#pagejson)
- [Component Templates](#component-templates)
  - [index.ts (with mobx store binding)](#componentts)
  - [index.wxml (with Vant Weapp)](#componentwxml)
  - [index.wxss](#componentwxss)
  - [index.json](#componentjson)
- [Navigation Bar Component (custom nav)](#navigation-bar-component)
  - drop-in files under `examples/navigation-bar/`
- [Store Templates](#store-templates)
  - [list.store.ts (mobx-miniprogram)](#liststorets)
  - [index.ts (re-exports)](#store-indexts)
- [Service Templates](#service-templates)
  - [api.ts (API service layer)](#apits)
- [Utils Templates](#utils-templates)
  - [request.ts (Promise wrapper)](#requestts)

---

## App Config Templates

### app.ts

```typescript
App({
  onLaunch() {
    // Initialize global data
    const info = wx.getSystemInfoSync()
    console.log('System info:', info)
  },

  globalData: {
    // Global shared data (non-reactive, for non-UI data only)
  }
})
```

### app.json

```json
{
  "pages": [
    "pages/index/index"
  ],
  "window": {
    "navigationBarTitleText": "Example",
    "navigationBarBackgroundColor": "#ffffff",
    "navigationBarTextStyle": "black"
  },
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
    "van-popup": "@vant/weapp/popup/index",
    "van-action-sheet": "@vant/weapp/action-sheet/index"
  },
  "sitemapLocation": "sitemap.json"
}
```

**Variant — custom navigation** (branded bar on every page). Set
`navigationStyle: "custom"` and register the `navigation-bar` component
globally so all pages can use `<navigation-bar />`:

```json
{
  "pages": ["pages/index/index"],
  "window": {
    "navigationBarTitleText": "Example",
    "navigationBarBackgroundColor": "#8a1c1c",
    "navigationBarTextStyle": "white",
    "navigationStyle": "custom"
  },
  "usingComponents": {
    "navigation-bar": "/components/navigation-bar/navigation-bar",
    "van-button": "@vant/weapp/button/index"
  },
  "sitemapLocation": "sitemap.json"
}
```

**Variant — Skyline renderer** (native rendering thread; smoother
animation/scrolling). Add the `renderer` + `rendererOptions.skyline` block and
the glass-easel framework. Skyline does not draw the native title bar, so it is
paired with custom navigation. To revert to the default WebView engine, simply
omit these keys.

```json
{
  "pages": ["pages/index/index"],
  "window": {
    "navigationBarTitleText": "Example",
    "navigationStyle": "custom"
  },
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
  "lazyCodeLoading": "requiredComponents",
  "usingComponents": {
    "navigation-bar": "/components/navigation-bar/navigation-bar"
  },
  "sitemapLocation": "sitemap.json"
}
```

> **Skyline is not a drop-in swap.** It supports a narrower WXSS/component surface
> than WebView and requires re-testing. Read `references/rendering-engine.md`
> before switching — it covers per-page migration, the `rendererOptions` fields,
> when to choose each engine, and the compatibility gotchas.

---

## Page Templates

### page.ts

```typescript
import { createStoreBindings } from 'mobx-miniprogram-bindings'
import { listStore } from '../../stores/list.store'

interface PageData {
  isLoading: boolean
  keyword: string
}

Page({
  data: {
    isLoading: true,
    keyword: ''
  } satisfies PageData,

  onLoad() {
    // Step 1: Bind mobx store
    this.storeBindings = createStoreBindings(this, {
      store: listStore,
      fields: ['list', 'listCount'],
      actions: ['fetchList', 'resetList']
    })
  },

  onShow() {
    // Step 2: Refresh data each time the page is shown
    this.loadData()
  },

  onShareAppMessage() {
    return {
      title: 'Welcome to share',
      path: '/pages/index/index'
    }
  },

  onUnload() {
    // Step 3: Must clean up store bindings to prevent memory leaks
    this.storeBindings.destroyStoreBindings()
  },

  async loadData() {
    this.setData({ isLoading: true })
    await this.fetchList()
    this.setData({ isLoading: false })
  },

  onTapItem(e: WechatMiniprogram.TouchEvent) {
    const { id } = e.currentTarget.dataset
    wx.navigateTo({ url: `/pages/detail/index?id=${id}` })
  },

  onKeywordChange(e: WechatMiniprogram.CustomEvent) {
    this.setData({ keyword: e.detail })
  }
})
```

### page.wxml

```xml
<van-loading
  wx:if="{{isLoading}}"
  custom-class="page-loading"
  size="48rpx"
  color="#07c160"
/>

<block wx:else>
  <van-cell-group>
    <van-cell
      wx:for="{{list}}"
      wx:key="id"
      title="{{item.name}}"
      label="ID: {{item.id}}"
      is-link
      data-id="{{item.id}}"
      bind:click="onTapItem"
    />
  </van-cell-group>
</block>
```

### page.wxss

```css
/* Vant custom theme variables */
page {
  --van-cell-font-size: 30rpx;
  --van-cell-vertical-padding: 24rpx;
}

.page-loading {
  display: flex;
  justify-content: center;
  padding-top: 200rpx;
}

/* Only hand-write styles when Vant cannot cover the requirement */
```

### page.json

```json
{
  "navigationBarTitleText": "Page Title",
  "navigationBarBackgroundColor": "#ffffff",
  "navigationBarTextStyle": "black",
  "enablePullDownRefresh": false,
  "usingComponents": {}
}
```

> **Note:** It is recommended to register Vant components globally in `app.json`, so page `usingComponents` usually stays empty. Only register page-specific components here.

---

## Component Templates

### component.ts

```typescript
import { createComponentBindings } from 'mobx-miniprogram-bindings'
import { listStore } from '../../stores/list.store'

Component({
  properties: {
    list: {
      type: Array,
      value: [] as Array<{ id: number; name: string }>
    },
    title: { type: String, value: '' },
    loading: { type: Boolean, value: false }
  },

  data: {
    innerState: false
  },

  lifetimes: {
    attached() {
      // Optionally bind store (only when component needs direct store access)
      this.storeBindings = createComponentBindings(this, {
        store: listStore,
        fields: [] as string[],
        actions: [] as string[]
      })
    },
    detached() {
      // Must clean up store bindings
      if (this.storeBindings) {
        this.storeBindings.destroyStoreBindings()
      }
    }
  },

  methods: {
    onItemTap(e: WechatMiniprogram.TouchEvent) {
      if (this.data.loading) return
      const { id } = e.currentTarget.dataset
      // Notify parent via triggerEvent; component does not navigate itself
      this.triggerEvent('itemtap', { id })
    },

    onActionTap() {
      this.triggerEvent('action', { value: this.properties.title })
    }
  }
})
```

### component.wxml

```xml
<view class="comp-wrapper {{loading ? 'comp-loading' : ''}}">
  <van-cell-group title="{{title}}">
    <van-cell
      wx:for="{{list}}"
      wx:key="id"
      title="{{item.name}}"
      is-link
      data-id="{{item.id}}"
      bind:click="onItemTap"
    />
  </van-cell-group>

  <van-loading wx:if="{{loading}}" custom-class="comp-loading-bar" />
</view>
```

### component.wxss

```css
.comp-wrapper {
  margin-bottom: 16rpx;
}

.comp-loading {
  opacity: 0.6;
  pointer-events: none;
}

.comp-loading-bar {
  display: flex;
  justify-content: center;
  padding: 32rpx 0;
}

/* Vant theme customization */
.comp-wrapper {
  --van-cell-font-size: 28rpx;
}
```

### component.json

```json
{
  "component": true,
  "usingComponents": {}
}
```

---

## Navigation Bar Component

A reusable custom navigation bar aligned with the WeChat capsule button. Use it
when the project runs with `"navigationStyle": "custom"` in `app.json` (which
disables the native title bar on **every** page). Register it globally in
`app.json` → `usingComponents` so all pages can drop in `<navigation-bar />`.

**When to use custom navigation:** when the design needs a colored/branded bar,
in-bar controls (search, tabs, avatars via the `left`/`center`/`right` slots),
or a look consistent across pages. If native navigation suffices, skip this and
keep the default style.

**Contract:**

| Property | Type | Default | Purpose |
|----------|------|---------|---------|
| `title` | String | `''` | Center title text (falls back to the `center` slot) |
| `back` | Boolean | `true` | Show the back button (set `false` on tabBar pages) |
| `homeButton` | Boolean | `false` | Show a "back to home" button |
| `color` | String | `''` | Foreground (text/icon) color |
| `background` | String | `''` | Bar background color |
| `loading` | Boolean | `false` | Show a loading spinner before the title |
| `show` | Boolean | `true` | Toggle visibility (keeps height placeholder) |
| `animated` | Boolean | `true` | Fade transition on show/hide |
| `delta` | Number | `1` | Page-stack depth for the back action |

Events: `bind:back` (back tapped), `bind:home` (home tapped). Named slots:
`left`, `center`, `right`.

Usage in a page WXML (component receives data via properties, never fetches):

```xml
<!-- tabBar page: no back button -->
<navigation-bar title="Home" back="{{false}}" color="#ffffff" background="#8a1c1c" />

<!-- sub page: with back button -->
<navigation-bar title="Detail" back="{{true}}" color="#ffffff" background="#8a1c1c" />
```

### Source files (drop-in, copy verbatim)

Unlike the Page/Store/Service templates above, this component is **copied as-is**,
not adapted per feature — only the properties you pass in a page differ. The four
complete source files live under the skill's `examples/` directory:

```
examples/navigation-bar/
├── navigation-bar.ts      # component logic (capsule alignment, back/home, show observer)
├── navigation-bar.wxml    # WeUI structure with left/center/right slots
├── navigation-bar.wxss    # full WeUI stylesheet (mask icons + loading keyframe)
└── navigation-bar.json    # { "component": true, "styleIsolation": "apply-shared" }
```

**To install:** copy the whole `examples/navigation-bar/` directory to
`miniprogram/components/navigation-bar/`, then register it globally in `app.json`
→ `usingComponents` (see the "custom navigation" app.json variant above).

Notes on the source files:

- **`navigation-bar.ts`** — uses `wx.getWindowInfo()` / `wx.getDeviceInfo()`
  (base library ≥ 2.20.1). On older base libraries, substitute the deprecated
  `wx.getSystemInfo()` (its single result carries `windowWidth`, `safeArea`, and
  `platform`). This is the only edit the file may need.
- **`navigation-bar.wxss`** — intentionally written in `px`, not `rpx`: it maps to
  native chrome dimensions (44px iOS / 48px Android + `env(safe-area-inset-top)`),
  the documented exception to the rpx rule. Copy it verbatim; do not convert.
- **`navigation-bar.json`** — `styleIsolation: "apply-shared"` lets the page's
  color/background props reach the bar. Keep as-is.

> **Layout note:** the bar uses `position: relative` (normal flow), so page
> content placed after `<navigation-bar />` sits below it automatically — no
> manual top padding needed. The `env(safe-area-inset-top)` handles the notch.

---

## Store Templates

### list.store.ts

```typescript
import { observable, action } from 'mobx-miniprogram'
import { getList } from '../services/api'

/** List item type */
export interface ListItem {
  id: number
  name: string
}

/** List Store */
export const listStore = observable({
  // ========== observable state ==========
  list: [] as ListItem[],
  isLoading: false,
  page: 1,
  hasMore: true,

  // ========== computed ==========
  get listCount() {
    return this.list.length
  },

  // ========== actions ==========
  fetchList: action(async function (this: typeof listStore) {
    if (this.isLoading) return
    this.isLoading = true

    try {
      const res = await getList({ page: this.page })
      this.list = this.page === 1 ? res : [...this.list, ...res]
      this.hasMore = res.length > 0
    } catch (e) {
      wx.showToast({ title: 'Failed to load', icon: 'error' })
    } finally {
      this.isLoading = false
    }
  }),

  loadMore: action(async function (this: typeof listStore) {
    if (!this.hasMore || this.isLoading) return
    this.page += 1
    await this.fetchList()
  }),

  resetList: action(function (this: typeof listStore) {
    this.list = []
    this.page = 1
    this.hasMore = true
    this.isLoading = false
  })
})
```

### index.ts

```typescript
/**
 * Unified export for all stores
 *
 * Usage: import { listStore, userStore } from '../../stores'
 */
export { listStore } from './list.store'
// export { userStore } from './user.store'
```

---

## Service Templates

### api.ts

```typescript
import { request } from '../utils/request'

// ========== Type definitions ==========

export interface ListParams {
  page?: number
  pageSize?: number
}

export interface ListItem {
  id: number
  name: string
}

export interface ListResponse {
  list: ListItem[]
  total: number
}

// ========== API functions ==========

const BASE_URL = 'https://api.example.com'

/** Fetch list data */
export async function getList(params: ListParams = {}): Promise<ListItem[]> {
  const res = await request<ListResponse>({
    url: `${BASE_URL}/list`,
    data: params
  })
  return res.list
}

/** Fetch detail */
export async function getDetail(id: number): Promise<ListItem> {
  return request<ListItem>({
    url: `${BASE_URL}/detail/${id}`
  })
}
```

---

## Utils Templates

### request.ts

```typescript
/**
 * Promise wrapper for wx.request
 *
 * Usage:
 *   import { request } from '../utils/request'
 *   const data = await request({ url: '...', method: 'GET' })
 */

type RequestMethod = 'GET' | 'POST' | 'PUT' | 'DELETE'

interface RequestOptions {
  url: string
  method?: RequestMethod
  data?: Record<string, unknown>
  header?: Record<string, string>
}

/** Generic request function */
export function request<T>(options: RequestOptions): Promise<T> {
  return new Promise((resolve, reject) => {
    wx.request({
      url: options.url,
      method: options.method || 'GET',
      data: options.data,
      header: {
        'Content-Type': 'application/json',
        ...options.header
      },
      success(res) {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve(res.data as T)
        } else {
          wx.showToast({ title: `Request failed: ${res.statusCode}`, icon: 'error' })
          reject(new Error(`HTTP ${res.statusCode}`))
        }
      },
      fail(err) {
        wx.showToast({ title: 'Network error', icon: 'none' })
        reject(err)
      }
    })
  })
}
```
