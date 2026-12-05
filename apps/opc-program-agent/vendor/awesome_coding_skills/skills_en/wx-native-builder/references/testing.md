# WeChat Mini Program Testing Guide

## Overview

This guide covers **unit and component testing** for native WeChat mini-programs using **Jest** + **miniprogram-simulate**. End-to-end (e2e) testing is covered by the separate `playwright-e2e` skill.

## Test Layers

| Layer | What to Test | Tools | Example |
|-------|-------------|-------|---------|
| **Store** | mobx state mutations, actions, computed values | Jest | User login flow updates `userStore.isLoggedIn` |
| **Service** | API calls, request/response mapping, error handling | Jest + mocked `wx.request` | `fetchGuaList()` returns parsed array |
| **Utils** | Pure functions, formatters, validators | Jest | `formatPhone('13800138000')` → `'138****8000'` |
| **Component** | Rendering, props, events, slots | Jest + miniprogram-simulate | `<gua-card>` renders title and emits `tap` event |
| **Page** | Lifecycle, store bindings, user interactions | Jest + miniprogram-simulate | `onLoad` fetches data, `onTap` navigates |

## Directory Structure

Tests live under `miniprogram/*/tests/` (one `tests/` sibling per tested module):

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

> **Why `/tests/` not `/__tests__/`?** The `tests` folder name (no leading `__`) is cleaner and more explicit. Configure `project.config.json` → `packOptions.ignore` to exclude `tests` from the production mini-program package.

## Test Harness Setup

### 1. Install Dependencies

```bash
npm i -D jest @types/jest ts-jest typescript
npm i -D jest-environment-jsdom miniprogram-simulate
```

### 2. Drop In Template Files

Copy the following templates from `examples/` to your project root:

| Template File | Destination | Purpose |
|--------------|-------------|---------|
| `examples/jest.config.template.js` | `jest.config.js` | Jest runner configuration |
| `examples/tsconfig.test.template.json` | `tsconfig.test.json` | TypeScript config for tests (CommonJS target) |
| `examples/test/jest.setup.template.ts` | `test/jest.setup.ts` | Install `wx` mock globally before tests run |
| `examples/test/wx-mock.template.ts` | `test/wx-mock.ts` | In-memory mock of `wx` storage/request/UI/navigation APIs |
| `examples/test/simulate.template.ts` | `test/simulate.ts` | Helpers for rendering pages/components with `miniprogram-simulate` |
| `examples/test/types.template.d.ts` | `test/types.d.ts` | Ambient type declarations for test helpers |

### 3. Add npm Scripts

Add to `package.json`:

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

### 4. Configure Build Exclusion

In `project.config.json`, add `packOptions.ignore` to exclude test files from the production package:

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

See `examples/project.config.template.json` for the full recommended configuration.

---

## Writing Tests

### Store Tests

**Test:** state mutations, computed values, async actions.

```typescript
// miniprogram/stores/tests/user.store.test.ts
import { resetWxMock, seedStorage } from '../../../test/wx-mock'
import { userStore } from '../user.store'

describe('userStore', () => {
  beforeEach(() => {
    resetWxMock()
    userStore.logout() // Reset to initial state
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

**Key points:**
- Call `resetWxMock()` in `beforeEach` to clear storage and recorded calls.
- Use `seedStorage(key, value)` to simulate pre-existing data (e.g., a logged-in session).
- Test computed values (`isLoggedIn`) separately from raw state (`token`).

### Service Tests

**Test:** API calls, response parsing, error handling.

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

**Key points:**
- Mock `wxMock.request` to invoke the `success` or `fail` callback with canned responses.
- Assert both the return value AND the fact that `wx.request` was called with the expected URL/params.
- Test error paths (network failure, HTTP 4xx/5xx, malformed response).

### Utils Tests

**Test:** pure functions, formatters, validators.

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

**Key points:**
- Utils are pure functions — no mocks needed.
- Test edge cases (empty input, invalid formats, boundary values).

### Component Tests

**Test:** rendering, properties, events, slots.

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

**Key points:**
- Call `reinstallWxMock()` in `beforeEach` (simulate may reset the global between tests).
- Use `simulate.load(path)` to register the component definition; `simulate.render(id, props)` to instantiate it.
- Query the DOM with `.querySelector()`, assert `.dom.textContent` or presence.
- Assert events via `comp.addEventListener('eventname', handler)` then `comp.dispatchEvent('tap')`.
- Always `comp.detach()` in `afterEach` to clean up.

### Page Tests

**Test:** lifecycle hooks (`onLoad`, `onShow`), store bindings, navigation.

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

    // Simulate a child component event
    page.triggerLifeTime('attached')
    page.instance.onCardTap({ detail: { id: 5 } })

    expect(wxMock.navigateTo).toHaveBeenCalledWith(expect.objectContaining({ url: '/pages/detail/detail?id=5' }))
  })
})
```

**Key points:**
- Use `loadPage(path, id, query)` (not `simulate.load`) — it translates `Page({...})` into a component simulate can render.
- `query` param becomes the `onLoad` options object; default `{}`.
- Assert `wx` navigation calls (`navigateTo`, `redirectTo`, `switchTab`).
- To test methods that depend on `onLoad` data, call them directly on `page.instance` after render.

---

## Mock API: `wx-mock.ts`

The test harness ships with a `wxMock` object exposing the WeChat API surface your app touches:

| Category | Methods |
|----------|---------|
| **Storage** | `getStorageSync`, `setStorageSync`, `removeStorageSync`, `clearStorageSync` |
| **Network** | `request` |
| **UI Feedback** | `showToast`, `showModal`, `showLoading`, `hideLoading` |
| **Navigation** | `navigateTo`, `navigateBack`, `redirectTo`, `switchTab` |

Every method is a `jest.fn()`, so you can:
- **Assert calls:** `expect(wxMock.showToast).toHaveBeenCalledWith({ title: 'Success' })`
- **Override behavior:** `wxMock.request.mockImplementation((opts) => opts.success?.({ data: {...} }))`

### Helpers

```typescript
import { wxMock, resetWxMock, seedStorage } from '../../test/wx-mock'

// Seed storage (simulate pre-existing data)
seedStorage('token', 'fake-jwt')

// Clear storage + reset all recorded calls (call in beforeEach)
resetWxMock()
```

---

## Test Patterns Checklist

- [ ] **Store tests** cover actions, computed values, and storage hydration
- [ ] **Service tests** mock `wx.request` and assert both success and error paths
- [ ] **Utils tests** cover edge cases (empty input, invalid formats, boundary values)
- [ ] **Component tests** assert rendering, props, events, and slots
- [ ] **Page tests** verify `onLoad` data fetching and navigation
- [ ] Every test suite calls `resetWxMock()` in `beforeEach`
- [ ] Component/page suites call `reinstallWxMock()` in `beforeEach`
- [ ] Component/page suites call `comp.detach()` / `page.detach()` in `afterEach`
- [ ] `project.config.json` → `packOptions.ignore` excludes `tests` folder
- [ ] Run `npm test` before every commit

---

## Running Tests

```bash
# All tests
npm test

# Watch mode (re-run on file change)
npm run test:watch

# Unit tests only (stores, utils, services)
npm run test:unit

# Component/page tests only
npm run test:component

# Coverage report
npm run test:coverage
```

Coverage output lands in `coverage/` (excluded from version control via `.gitignore`).

---

## Common Issues

### 1. `Cannot find module 'miniprogram-simulate'`

**Cause:** `miniprogram-simulate` not installed.

**Fix:** `npm i -D miniprogram-simulate`

### 2. `wx is not defined`

**Cause:** The `wx` mock wasn't installed before the test module imported code that references `wx`.

**Fix:** Ensure `test/jest.setup.ts` is listed in `jest.config.js` → `setupFiles`.

### 3. Component/page tests fail with `TypeError: Cannot read property 'X' of undefined`

**Cause:** `miniprogram-simulate` may reset the global `wx` between tests.

**Fix:** Call `reinstallWxMock()` in `beforeEach` for component/page suites.

### 4. Tests pass but the real app breaks

**Cause:** The mock doesn't faithfully reproduce WeChat's behavior (async timing, error shapes, etc.).

**Fix:** Complement unit/component tests with e2e tests via the `playwright-e2e` skill.

---

## Philosophy

**Unit/component tests** verify logic in isolation — fast, deterministic, run on every commit. **E2e tests** (separate skill) verify the app as a whole in a real or simulated WeChat environment — slower, flakier, run before release. Use both layers to balance speed and confidence.
