# 微信小程序测试指南

## 概述

本指南涵盖基于 **Jest** + **miniprogram-simulate** 的原生微信小程序**单元和组件测试**。端到端（e2e）测试由独立的 `playwright-e2e` 技能覆盖。

## 测试分层

| 层级 | 测试内容 | 工具 | 示例 |
|------|---------|------|------|
| **Store** | mobx 状态变更、actions、computed 值 | Jest | 用户登录流程更新 `userStore.isLoggedIn` |
| **Service** | API 调用、请求/响应映射、错误处理 | Jest + mock `wx.request` | `fetchGuaList()` 返回解析后的数组 |
| **Utils** | 纯函数、格式化器、验证器 | Jest | `formatPhone('13800138000')` → `'138****8000'` |
| **Component** | 渲染、属性、事件、插槽 | Jest + miniprogram-simulate | `<gua-card>` 渲染标题并触发 `tap` 事件 |
| **Page** | 生命周期、store bindings、用户交互 | Jest + miniprogram-simulate | `onLoad` 获取数据，`onTap` 导航 |

## 目录结构

测试文件放在 `miniprogram/*/tests/` 下（每个被测模块一个 `tests/` 同级目录）：

```
miniprogram/
├── stores/
│   ├── user.store.ts
│   └── tests/
│       └── user.store.test.ts
├── services/
│   ├── api.ts
│   └── tests/
│       └── api.test.ts
├── utils/
│   ├── request.ts
│   └── tests/
│       └── request.test.ts
├── components/
│   └── gua-card/
│       ├── gua-card.ts
│       ├── gua-card.wxml
│       ├── gua-card.wxss
│       ├── gua-card.json
│       └── tests/
│           └── gua-card.test.ts
└── pages/
    └── index/
        ├── index.ts
        ├── index.wxml
        ├── index.wxss
        ├── index.json
        └── tests/
            └── index.test.ts
```

> **为什么用 `/tests/` 而非 `/__tests__/`？** `tests` 文件夹名（无双下划线前缀）更简洁明确。在 `project.config.json` → `packOptions.ignore` 中配置排除 `tests` 文件夹，确保其不进入小程序生产包。

## 测试工具搭建

### 1. 安装依赖

```bash
npm i -D jest @types/jest ts-jest typescript
npm i -D jest-environment-jsdom miniprogram-simulate
```

### 2. 复制模板文件

将以下模板从 `examples/` 复制到项目根目录：

| 模板文件 | 目标位置 | 用途 |
|---------|---------|------|
| `examples/jest.config.template.js` | `jest.config.js` | Jest 运行器配置 |
| `examples/tsconfig.test.template.json` | `tsconfig.test.json` | 测试用 TypeScript 配置（CommonJS 目标） |
| `examples/test/jest.setup.template.ts` | `test/jest.setup.ts` | 在测试运行前全局安装 `wx` mock |
| `examples/test/wx-mock.template.ts` | `test/wx-mock.ts` | `wx` storage/request/UI/navigation API 的内存 Mock |
| `examples/test/simulate.template.ts` | `test/simulate.ts` | 使用 `miniprogram-simulate` 渲染页面/组件的辅助函数 |
| `examples/test/types.template.d.ts` | `test/types.d.ts` | 测试辅助函数的全局类型声明 |

### 3. 添加 npm Scripts

在 `package.json` 中添加：

```json
{
  "scripts": {
    "test": "jest",
    "test:unit": "jest stores utils services",
    "test:component": "jest components pages",
    "test:watch": "jest --watch",
    "test:coverage": "jest --coverage"
  }
}
```

### 4. 配置构建排除

在 `project.config.json` 中添加 `packOptions.ignore`，排除测试文件不进入生产包：

```json
{
  "packOptions": {
    "ignore": [
      {
        "type": "folder",
        "value": "tests"
      }
    ]
  }
}
```

完整的推荐配置见 `examples/project.config.template.json`。

---

## 编写测试

### Store 测试

**测试：** 状态变更、computed 值、异步 actions。

```typescript
// miniprogram/stores/tests/user.store.test.ts
import { resetWxMock, seedStorage } from '../../../test/wx-mock'
import { userStore } from '../user.store'

describe('userStore', () => {
  beforeEach(() => {
    resetWxMock()
    userStore.logout() // 重置到初始状态
  })

  it('should start logged out', () => {
    expect(userStore.isLoggedIn).toBe(false)
    expect(userStore.token).toBe('')
  })

  it('should compute isLoggedIn from token presence', () => {
    userStore.setToken('fake-jwt')
    expect(userStore.isLoggedIn).toBe(true)
  })

  it('should load token from storage on hydrate', () => {
    seedStorage('token', 'stored-jwt')
    userStore.hydrate()
    expect(userStore.token).toBe('stored-jwt')
    expect(userStore.isLoggedIn).toBe(true)
  })
})
```

**要点：**
- 在 `beforeEach` 中调用 `resetWxMock()` 清理 storage 和已记录的调用。
- 使用 `seedStorage(key, value)` 模拟预先存在的数据（如已登录的 session）。
- 分别测试 computed 值（`isLoggedIn`）和原始状态（`token`）。

### Service 测试

**测试：** API 调用、响应解析、错误处理。

```typescript
// miniprogram/services/tests/api.test.ts
import { wxMock, resetWxMock } from '../../../test/wx-mock'
import { fetchGuaList } from '../api'

describe('fetchGuaList', () => {
  beforeEach(() => {
    resetWxMock()
  })

  it('should return parsed gua array on success', async () => {
    wxMock.request.mockImplementationOnce((opts) => {
      opts.success?.({ data: { code: 0, data: [{ id: 1, name: 'Qian' }] }, statusCode: 200 } as any)
    })

    const result = await fetchGuaList()
    expect(result).toEqual([{ id: 1, name: 'Qian' }])
    expect(wxMock.request).toHaveBeenCalledWith(expect.objectContaining({ url: expect.stringContaining('/gua') }))
  })

  it('should throw on network error', async () => {
    wxMock.request.mockImplementationOnce((opts) => {
      opts.fail?.({ errMsg: 'network timeout' } as any)
    })

    await expect(fetchGuaList()).rejects.toThrow('network timeout')
  })
})
```

**要点：**
- Mock `wxMock.request` 以调用 `success` 或 `fail` 回调并传入预设响应。
- 同时断言返回值以及 `wx.request` 被以预期的 URL/参数调用的**事实**。
- 测试错误路径（网络故障、HTTP 4xx/5xx、响应格式异常）。

### Utils 测试

**测试：** 纯函数、格式化器、验证器。

```typescript
// miniprogram/utils/tests/format.test.ts
import { formatPhone, formatDate } from '../format'

describe('formatPhone', () => {
  it('should mask middle 4 digits', () => {
    expect(formatPhone('13800138000')).toBe('138****8000')
  })

  it('should return original string if length != 11', () => {
    expect(formatPhone('12345')).toBe('12345')
  })
})

describe('formatDate', () => {
  it('should format timestamp as YYYY-MM-DD', () => {
    const ts = new Date('2026-07-03T12:00:00Z').getTime()
    expect(formatDate(ts)).toBe('2026-07-03')
  })
})
```

**要点：**
- Utils 是纯函数 —— 无需 mock。
- 测试边界情况（空输入、非法格式、边界值）。

### Component 测试

**测试：** 渲染、属性、事件、插槽。

```typescript
// miniprogram/components/gua-card/tests/gua-card.test.ts
import { simulate, reinstallWxMock } from '../../../../test/simulate'

describe('gua-card', () => {
  let comp: ReturnType<typeof simulate.render>

  beforeEach(() => {
    reinstallWxMock()
  })

  afterEach(() => {
    comp?.detach()
  })

  it('should render title from properties', () => {
    const id = simulate.load('/components/gua-card/gua-card')
    comp = simulate.render(id, { title: '乾 (Qian)', index: 1 })

    const titleElem = comp.querySelector('.title')
    expect(titleElem?.dom?.textContent).toBe('乾 (Qian)')
  })

  it('should emit tap event with index when clicked', () => {
    const id = simulate.load('/components/gua-card/gua-card')
    comp = simulate.render(id, { index: 3 })

    const handler = jest.fn()
    comp.addEventListener('cardtap', handler)

    comp.dispatchEvent('tap')
    expect(handler).toHaveBeenCalledWith(expect.objectContaining({ detail: { index: 3 } }))
  })

  it('should show loading state when loading=true', () => {
    const id = simulate.load('/components/gua-card/gua-card')
    comp = simulate.render(id, { loading: true })

    const loader = comp.querySelector('.loading')
    expect(loader).toBeTruthy()
  })
})
```

**要点：**
- 在 `beforeEach` 中调用 `reinstallWxMock()`（simulate 可能在测试之间重置全局状态）。
- 使用 `simulate.load(path)` 注册组件定义；`simulate.render(id, props)` 实例化组件。
- 通过 `.querySelector()` 查询 DOM，使用 `.dom.textContent` 或存在性断言。
- 通过 `comp.addEventListener('eventname', handler)` 然后 `comp.dispatchEvent('tap')` 断言事件。
- 始终在 `afterEach` 中调用 `comp.detach()` 进行清理。

### Page 测试

**测试：** 生命周期钩子（`onLoad`、`onShow`）、store bindings、导航。

```typescript
// miniprogram/pages/index/tests/index.test.ts
import { loadPage, reinstallWxMock, simulate } from '../../../../test/simulate'
import { wxMock, resetWxMock } from '../../../../test/wx-mock'

describe('index page', () => {
  let page: ReturnType<typeof simulate.render>

  beforeEach(() => {
    resetWxMock()
    reinstallWxMock()
  })

  afterEach(() => {
    page?.detach()
  })

  it('should fetch gua list on load', () => {
    wxMock.request.mockImplementationOnce((opts) => {
      opts.success?.({ data: { code: 0, data: [] }, statusCode: 200 } as any)
    })

    const id = loadPage('/pages/index/index', 'index-test')
    page = simulate.render(id)

    expect(wxMock.request).toHaveBeenCalledWith(expect.objectContaining({ url: expect.stringContaining('/gua') }))
  })

  it('should navigate to detail on card tap', () => {
    const id = loadPage('/pages/index/index', 'index-test')
    page = simulate.render(id)

    // 模拟子组件事件
    page.triggerLifeTime('attached')
    page.instance.onCardTap({ detail: { id: 5 } })

    expect(wxMock.navigateTo).toHaveBeenCalledWith(expect.objectContaining({ url: '/pages/detail/detail?id=5' }))
  })
})
```

**要点：**
- 使用 `loadPage(path, id, query)`（而非 `simulate.load`）—— 它将 `Page({...})` 转换为 simulate 可渲染的组件。
- `query` 参数会成为 `onLoad` 的 options 对象；默认为 `{}`。
- 断言 `wx` 导航调用（`navigateTo`、`redirectTo`、`switchTab`）。
- 如需测试依赖 `onLoad` 数据的方法，渲染后在 `page.instance` 上直接调用。

---

## Mock API: `wx-mock.ts`

测试工具附带 `wxMock` 对象，暴露应用所需的微信 API 接口：

| 类别 | 方法 |
|------|------|
| **Storage** | `getStorageSync`、`setStorageSync`、`removeStorageSync`、`clearStorageSync` |
| **Network** | `request` |
| **UI 反馈** | `showToast`、`showModal`、`showLoading`、`hideLoading` |
| **导航** | `navigateTo`、`navigateBack`、`redirectTo`、`switchTab` |

每个方法都是 `jest.fn()`，因此可以：
- **断言调用：** `expect(wxMock.showToast).toHaveBeenCalledWith({ title: 'Success' })`
- **覆盖行为：** `wxMock.request.mockImplementation((opts) => opts.success?.({ data: {...} }))`

### 辅助函数

```typescript
import { wxMock, resetWxMock, seedStorage } from '../../test/wx-mock'

// 预填充 storage（模拟已存在的数据）
seedStorage('token', 'fake-jwt')

// 清空 storage + 重置所有记录的调用（在 beforeEach 中调用）
resetWxMock()
```

---

## 测试模式自检清单

- [ ] **Store 测试**覆盖 actions、computed 值和 storage 数据恢复
- [ ] **Service 测试** mock `wx.request` 并断言成功和错误两条路径
- [ ] **Utils 测试**覆盖边界情况（空输入、非法格式、边界值）
- [ ] **Component 测试**断言渲染、props、事件和插槽
- [ ] **Page 测试**验证 `onLoad` 数据获取和导航
- [ ] 每个测试套件在 `beforeEach` 中调用 `resetWxMock()`
- [ ] Component/page 测试套件在 `beforeEach` 中调用 `reinstallWxMock()`
- [ ] Component/page 测试套件在 `afterEach` 中调用 `comp.detach()` / `page.detach()`
- [ ] `project.config.json` → `packOptions.ignore` 排除 `tests` 文件夹
- [ ] 每次提交前运行 `npm test`

---

## 运行测试

```bash
# 全部测试
npm test

# Watch 模式（文件变更时重新运行）
npm run test:watch

# 仅单元测试（stores, utils, services）
npm run test:unit

# 仅组件/页面测试
npm run test:component

# 覆盖率报告
npm run test:coverage
```

覆盖率输出在 `coverage/` 目录（已通过 `.gitignore` 排除版本控制）。

---

## 常见问题

### 1. `Cannot find module 'miniprogram-simulate'`

**原因：** `miniprogram-simulate` 未安装。

**解决：** `npm i -D miniprogram-simulate`

### 2. `wx is not defined`

**原因：** `wx` mock 未在测试模块加载引用 `wx` 的代码之前安装。

**解决：** 确保 `test/jest.setup.ts` 已配置在 `jest.config.js` → `setupFiles` 中。

### 3. 组件/页面测试报 `TypeError: Cannot read property 'X' of undefined`

**原因：** `miniprogram-simulate` 可能在测试之间重置了全局 `wx`。

**解决：** 在组件/页面测试套件的 `beforeEach` 中调用 `reinstallWxMock()`。

### 4. 测试通过但真实应用出问题

**原因：** mock 未能忠实复现微信的真实行为（异步时序、错误形状等）。

**解决：** 通过 `playwright-e2e` 技能补充 e2e 测试来配合单元/组件测试。

---

## 测试哲学

**单元/组件测试**在隔离环境中验证逻辑 —— 快速、确定、每次提交运行。**E2E 测试**（独立技能）在真实或模拟微信环境中整体验证应用 —— 较慢、偶有波动、发布前运行。使用两层测试以平衡速度与信心。
