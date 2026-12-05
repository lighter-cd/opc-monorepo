# 代码模板

## 目录

- [App 配置模板](#app-配置模板)
  - [app.ts](#appts)
  - [app.json](#appjson)（含自定义导航栏 / Skyline 渲染器变体）
- [Page 模板](#page-模板)
  - [index.ts（绑定 mobx store）](#pagets)
  - [index.wxml（使用 Vant Weapp）](#pagewxml)
  - [index.wxss](#pagewxss)
  - [index.json](#pagejson)
- [Component 模板](#component-模板)
  - [index.ts（绑定 mobx store）](#componentts)
  - [index.wxml（使用 Vant Weapp）](#componentwxml)
  - [index.wxss](#componentwxss)
  - [index.json](#componentjson)
- [Navigation Bar Component（自定义导航栏）](#navigation-bar-component自定义导航栏)
- [Store 模板](#store-模板)
  - [list.store.ts（mobx-miniprogram）](#liststorets)
  - [index.ts（合并导出）](#store-indexts)
- [Service 模板](#service-模板)
  - [api.ts（API 服务层）](#apits)
- [Utils 模板](#utils-模板)
  - [request.ts（Promise 封装）](#requestts)

---

## App 配置模板

### app.ts

```typescript
App({
  onLaunch() {
    // 初始化全局数据
    const info = wx.getSystemInfoSync()
    console.log('System info:', info)
  },

  globalData: {
    // 全局共享数据（非响应式，仅用于非 UI 数据）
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
    "navigationBarTitleText": "示例",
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

**变体 —— 自定义导航栏**（每个页面使用品牌导航栏）。设置
`navigationStyle: "custom"` 并全局注册 `navigation-bar` 组件，
使所有页面可使用 `<navigation-bar />`：

```json
{
  "pages": ["pages/index/index"],
  "window": {
    "navigationBarTitleText": "示例",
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

**变体 —— Skyline 渲染器**（原生渲染线程；更流畅的动画/滚动）。添加
`renderer` + `rendererOptions.skyline` 块和 glass-easel framework。
Skyline 不绘制原生标题栏，因此需搭配自定义导航栏使用。要回退到默认的
WebView 引擎，只需省略这些键。

```json
{
  "pages": ["pages/index/index"],
  "window": {
    "navigationBarTitleText": "示例",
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

> **Skyline 并非直接替换。** 它支持的 WXSS/组件表面比 WebView 更窄，
> 需要重新测试。切换前请阅读 `references/rendering-engine.md` ——
> 其中包含逐页迁移、`rendererOptions` 字段说明、何时选择每种引擎，
> 以及兼容性注意事项。

---

## Page 模板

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
    // Step 1: 绑定 mobx store
    this.storeBindings = createStoreBindings(this, {
      store: listStore,
      fields: ['list', 'listCount'],
      actions: ['fetchList', 'resetList']
    })
  },

  onShow() {
    // Step 2: 每次展示时刷新数据
    this.loadData()
  },

  onShareAppMessage() {
    return {
      title: '欢迎分享',
      path: '/pages/index/index'
    }
  },

  onUnload() {
    // Step 3: 必须清理 store bindings，防止内存泄漏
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
/* Vant 自定义主题变量 */
page {
  --van-cell-font-size: 30rpx;
  --van-cell-vertical-padding: 24rpx;
}

.page-loading {
  display: flex;
  justify-content: center;
  padding-top: 200rpx;
}

/* 仅在需要补充 Vant 无法覆盖的样式时手写 */
```

### page.json

```json
{
  "navigationBarTitleText": "页面标题",
  "navigationBarBackgroundColor": "#ffffff",
  "navigationBarTextStyle": "black",
  "enablePullDownRefresh": false,
  "usingComponents": {}
}
```

> **注意：** Vant 组件建议在 `app.json` 中全局注册，页面的 `usingComponents` 通常保持空对象。若页面有独用组件，再在此处局部注册。

---

## Component 模板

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
      // 按需绑定 store（仅当组件需要直接访问 store 数据时）
      this.storeBindings = createComponentBindings(this, {
        store: listStore,
        fields: [] as string[],
        actions: [] as string[]
      })
    },
    detached() {
      // 必须清理 store bindings
      if (this.storeBindings) {
        this.storeBindings.destroyStoreBindings()
      }
    }
  },

  methods: {
    onItemTap(e: WechatMiniprogram.TouchEvent) {
      if (this.data.loading) return
      const { id } = e.currentTarget.dataset
      // 通过 triggerEvent 通知父级，组件自身不发散行为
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

/* Vant 主题定制 */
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

## Navigation Bar Component（自定义导航栏）

一个可复用的自定义导航栏，与微信胶囊按钮对齐。当项目在 `app.json` 中使用
`"navigationStyle": "custom"`（关闭**所有**页面的原生标题栏）时使用。
在 `app.json` → `usingComponents` 中全局注册，使所有页面可使用
`<navigation-bar />`。

**何时使用自定义导航栏：** 当设计需要彩色/品牌导航栏、栏内控件（通过
`left`/`center`/`right` 插槽实现的搜索、标签、头像），或跨页面一致的
外观时使用。如果原生导航足够，则跳过此组件，保持默认样式。

**协议：**

| 属性 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `title` | String | `''` | 居中标题文本（回退到 `center` 插槽） |
| `back` | Boolean | `true` | 显示返回按钮（在 tabBar 页面设为 `false`） |
| `homeButton` | Boolean | `false` | 显示"返回首页"按钮 |
| `color` | String | `''` | 前景（文字/图标）颜色 |
| `background` | String | `''` | 导航栏背景色 |
| `loading` | Boolean | `false` | 在标题前显示加载动画 |
| `show` | Boolean | `true` | 切换可见性（保留高度占位） |
| `animated` | Boolean | `true` | 显示/隐藏时的淡入淡出过渡 |
| `delta` | Number | `1` | 返回操作的页面栈深度 |

Events：`bind:back`（返回按钮点击）、`bind:home`（主页按钮点击）。
Named slots：`left`、`center`、`right`。

在页面 WXML 中的使用示例（组件通过属性接收数据，绝不自行获取）：

```xml
<!-- tabBar 页面：无返回按钮 -->
<navigation-bar title="首页" back="{{false}}" color="#ffffff" background="#8a1c1c" />

<!-- 子页面：带返回按钮 -->
<navigation-bar title="详情" back="{{true}}" color="#ffffff" background="#8a1c1c" />
```

### 源文件（直接复制使用）

与上述 Page/Store/Service 模板不同，此组件是**直接复制使用**的，而非按功能适配 ——
只有传入的属性在不同页面间变化。四个完整源文件位于技能的 `examples/` 目录下：

```
examples/navigation-bar/
├── navigation-bar.ts      # 组件逻辑（胶囊对齐、返回/主页、显隐观察者）
├── navigation-bar.wxml    # WeUI 结构，含 left/center/right 插槽
├── navigation-bar.wxss    # 完整的 WeUI 样式表（mask 图标 + loading 关键帧动画）
└── navigation-bar.json    # { "component": true, "styleIsolation": "apply-shared" }
```

**安装：** 将整个 `examples/navigation-bar/` 目录复制到
`miniprogram/components/navigation-bar/`，然后在 `app.json` → `usingComponents`
中全局注册（参见上面"自定义导航栏"的 app.json 变体）。

关于源文件的注意事项：

- **`navigation-bar.ts`** —— 使用 `wx.getWindowInfo()` / `wx.getDeviceInfo()`
  （基础库 ≥ 2.20.1）。在旧基础库上，替换为已弃用的 `wx.getSystemInfo()`
  （其单一结果的 `windowWidth`、`safeArea` 和 `platform` 可代替）。
  这是该文件可能需要的唯一修改。
- **`navigation-bar.wxss`** —— 特意使用 `px` 而非 `rpx`：它映射到原生
  chrome 尺寸（iOS 44px / Android 48px + `env(safe-area-inset-top)`），
  是 rpx 规则的已文档化例外。直接复制使用，不要转换。
- **`navigation-bar.json`** —— `styleIsolation: "apply-shared"` 让页面的
  color/background 属性能够传递到导航栏。保持原样。

> **布局说明：** 导航栏使用 `position: relative`（正常流），因此
> `<navigation-bar />` 之后的页面内容自动位于其下方 —— 无需手动顶部
> padding。`env(safe-area-inset-top)` 处理刘海屏。

---

## Store 模板

### list.store.ts

```typescript
import { observable, action } from 'mobx-miniprogram'
import { getList } from '../services/api'

/** 列表项类型 */
export interface ListItem {
  id: number
  name: string
}

/** 列表 Store */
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
      wx.showToast({ title: '加载失败', icon: 'error' })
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
 * 统一导出所有 store
 *
 * 用法：import { listStore, userStore } from '../../stores'
 */
export { listStore } from './list.store'
// export { userStore } from './user.store'
```

---

## Service 模板

### api.ts

```typescript
import { request } from '../utils/request'

// ========== 类型定义 ==========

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

// ========== API 函数 ==========

const BASE_URL = 'https://api.example.com'

/** 获取列表数据 */
export async function getList(params: ListParams = {}): Promise<ListItem[]> {
  const res = await request<ListResponse>({
    url: `${BASE_URL}/list`,
    data: params
  })
  return res.list
}

/** 获取详情 */
export async function getDetail(id: number): Promise<ListItem> {
  return request<ListItem>({
    url: `${BASE_URL}/detail/${id}`
  })
}
```

---

## Utils 模板

### request.ts

```typescript
/**
 * wx.request 的 Promise 封装
 *
 * 用法：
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

/** 通用请求函数 */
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
          wx.showToast({ title: `请求失败: ${res.statusCode}`, icon: 'error' })
          reject(new Error(`HTTP ${res.statusCode}`))
        }
      },
      fail(err) {
        wx.showToast({ title: '网络异常', icon: 'none' })
        reject(err)
      }
    })
  })
}
```
