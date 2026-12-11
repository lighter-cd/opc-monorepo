/**
 * Minimal in-memory mock of the WeChat `wx` global for headless (jsdom) tests.
 *
 * Only the surface the app actually touches is implemented: synchronous local
 * storage, the async `wx.request`, and the UI feedback calls (`showToast`,
 * `showModal`) plus navigation. Every method is a `jest.fn`, so tests can both
 * assert on calls and override behaviour per-case via `mockImplementation`.
 *
 * The object is a singleton so it can be installed once on `globalThis.wx`
 * (see `jest.setup.ts`); call `resetWxMock()` in a `beforeEach` to clear the
 * storage and the recorded calls between tests.
 */

type StorageValue = unknown

/** Backing store for the synchronous storage API. */
const storage = new Map<string, StorageValue>()

export interface WxMock {
  // storage
  getStorageSync: jest.Mock<StorageValue, [string]>
  setStorageSync: jest.Mock<void, [string, StorageValue]>
  removeStorageSync: jest.Mock<void, [string]>
  clearStorageSync: jest.Mock<void, []>
  // networking
  request: jest.Mock<void, [WechatMiniprogram.RequestOption]>
  // UI feedback
  showToast: jest.Mock<void, [WechatMiniprogram.ShowToastOption?]>
  showModal: jest.Mock<void, [WechatMiniprogram.ShowModalOption?]>
  showLoading: jest.Mock<void, [WechatMiniprogram.ShowLoadingOption?]>
  hideLoading: jest.Mock<void, []>
  // navigation
  navigateTo: jest.Mock<void, [WechatMiniprogram.NavigateToOption]>
  navigateBack: jest.Mock<void, [WechatMiniprogram.NavigateBackOption?]>
  redirectTo: jest.Mock<void, [WechatMiniprogram.RedirectToOption]>
  switchTab: jest.Mock<void, [WechatMiniprogram.SwitchTabOption]>
}

export const wxMock: WxMock = {
  getStorageSync: jest.fn((key: string) => (storage.has(key) ? storage.get(key) : '')),
  setStorageSync: jest.fn((key: string, value: StorageValue) => {
    storage.set(key, value)
  }),
  removeStorageSync: jest.fn((key: string) => {
    storage.delete(key)
  }),
  clearStorageSync: jest.fn(() => {
    storage.clear()
  }),

  // Default: no-op. Tests override with `wxMock.request.mockImplementation(...)`
  // to invoke the success/fail callback with a canned response.
  request: jest.fn(),

  showToast: jest.fn(),
  showModal: jest.fn(),
  showLoading: jest.fn(),
  hideLoading: jest.fn(),

  navigateTo: jest.fn(),
  navigateBack: jest.fn(),
  redirectTo: jest.fn(),
  switchTab: jest.fn()
}

/** Directly seed a storage key (e.g. to simulate a logged-in session). */
export function seedStorage(key: string, value: StorageValue): void {
  storage.set(key, value)
}

/** Clear storage and reset every recorded call. Call from `beforeEach`. */
export function resetWxMock(): void {
  storage.clear()
  for (const value of Object.values(wxMock)) {
    ;(value as jest.Mock).mockReset()
  }
  // Re-apply the stateful default implementations the storage API relies on.
  wxMock.getStorageSync.mockImplementation((key: string) =>
    storage.has(key) ? storage.get(key) : ''
  )
  wxMock.setStorageSync.mockImplementation((key: string, value: StorageValue) => {
    storage.set(key, value)
  })
  wxMock.removeStorageSync.mockImplementation((key: string) => {
    storage.delete(key)
  })
  wxMock.clearStorageSync.mockImplementation(() => {
    storage.clear()
  })
}

/**
 * Install the mock onto the global scope. Uses `Object.assign` so that any
 * `wx` surface a test tool (e.g. miniprogram-simulate) may have already placed
 * on the global is preserved, with our storage/UI/navigation methods layered
 * on top.
 */
export function installWxMock(): void {
  const g = globalThis as unknown as { wx?: Record<string, unknown> }
  g.wx = Object.assign(g.wx || {}, wxMock)
}
