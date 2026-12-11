/**
 * Helpers for rendering native mini-program components and pages with
 * `miniprogram-simulate` under Jest (jsdom).
 *
 * `miniprogram-simulate` natively understands `Component({...})` definitions.
 * A `Page({...})` is not a component, so `loadPage()` temporarily shims the
 * global `Page` to translate a page options object into an equivalent
 * component (top-level methods → `methods`, `onLoad`/`onUnload` → lifetimes,
 * `onShow`/`onHide` → pageLifetimes). This lets pages be rendered and driven
 * with the same simulate API used for components.
 */

import simulate from 'miniprogram-simulate'
import { installWxMock } from './wx-mock'

/** Re-export so tests have a single import site. */
export { simulate }

type AnyRecord = Record<string, unknown>

/**
 * Convert a `Page({...})` options object into a `Component({...})` options
 * object that simulate can load. Query passed to `onLoad` defaults to `{}`;
 * pass real query params by calling the page's own methods after render, or by
 * supplying `query` here.
 */
function pageToComponent(options: AnyRecord, query: AnyRecord = {}): AnyRecord {
  const {
    data,
    onLoad,
    onReady,
    onShow,
    onHide,
    onUnload,
    // Lifecycle hooks we deliberately ignore for rendering purposes.
    onShareAppMessage: _share,
    onPullDownRefresh: _pull,
    onReachBottom: _reach,
    ...rest
  } = options as AnyRecord & Record<string, (...args: unknown[]) => unknown>

  const methods: AnyRecord = {}
  for (const key of Object.keys(rest)) {
    if (typeof (rest as AnyRecord)[key] === 'function') {
      methods[key] = (rest as AnyRecord)[key]
    }
  }

  return {
    data: data || {},
    methods,
    lifetimes: {
      attached(this: unknown) {
        if (typeof onLoad === 'function') onLoad.call(this, query)
        if (typeof onReady === 'function') onReady.call(this)
      },
      detached(this: unknown) {
        if (typeof onUnload === 'function') onUnload.call(this)
      }
    },
    pageLifetimes: {
      show(this: unknown) {
        if (typeof onShow === 'function') onShow.call(this)
      },
      hide(this: unknown) {
        if (typeof onHide === 'function') onHide.call(this)
      }
    }
  }
}

/**
 * Load a `Page`-defined module through simulate and return its component id.
 * `path` is the absolute path to the page's `index` (no extension).
 */
export function loadPage(path: string, id?: string, query: AnyRecord = {}): string {
  const g = globalThis as unknown as {
    Page?: (opts: AnyRecord) => unknown
    Component: (opts: AnyRecord) => unknown
  }
  const originalPage = g.Page
  // While the page module executes, `Page(...)` funnels into simulate's hooked
  // `Component(...)` so the definition is captured for this load.
  g.Page = (opts: AnyRecord) => g.Component(pageToComponent(opts, query))
  try {
    return simulate.load(path, id)
  } finally {
    g.Page = originalPage
  }
}

/**
 * Re-assert the `wx` mock after simulate has initialised its own environment,
 * ensuring the app's storage/toast/navigation calls hit our spies. Call at the
 * top of a `beforeEach` in simulate-based suites.
 */
export function reinstallWxMock(): void {
  installWxMock()
}
