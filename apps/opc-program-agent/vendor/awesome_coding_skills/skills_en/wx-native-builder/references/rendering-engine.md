# Rendering Engine: Skyline vs. WebView

WeChat Mini Programs can render pages with one of two engines. This document
covers how to switch between them, when each is appropriate, and the behavioral
differences that make the choice more than a config toggle.

## Table of Contents

- [The two engines](#the-two-engines)
- [How to switch](#how-to-switch)
  - [Enable Skyline (app-wide)](#enable-skyline-app-wide)
  - [Enable Skyline per page](#enable-skyline-per-page)
  - [Revert to WebView](#revert-to-webview)
- [rendererOptions.skyline fields](#rendereroptionsskyline-fields)
- [When to choose which](#when-to-choose-which)
- [Migration cautions (WebView → Skyline)](#migration-cautions-webview--skyline)
- [Interaction with this skill's conventions](#interaction-with-this-skills-conventions)

---

## The two engines

| | **WebView** (default) | **Skyline** |
|---|---|---|
| Rendering | Each page runs in its own WebView (HTML/CSS engine) | A dedicated native renderer on a separate thread |
| Strength | Maximum compatibility; every component and CSS feature works | Smoother animation, 60fps scrolling, lower memory, native gesture system |
| Cost | Heavier per-page WebView, jankier complex scroll/animation | Reduced component/CSS surface; some libraries not yet compatible |
| Base library | All versions | Requires ≥ 3.0.0 and `"componentFramework": "glass-easel"` |

Skyline is opt-in. A project stays on WebView until you add the `renderer`
configuration below.

---

## How to switch

### Enable Skyline (app-wide)

Add to `app.json`. Skyline requires the glass-easel component framework and,
in practice, custom navigation (`navigationStyle: "custom"`) since Skyline
does not draw the native title bar.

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

> Pair this with the `navigation-bar` component (see `templates.md` → Navigation
> Bar Component), because `navigationStyle: "custom"` removes the native bar on
> every page.

### Enable Skyline per page

To migrate incrementally, enable Skyline on individual pages instead of app-wide.
Set the renderer in the **page** `.json` (leave `app.json` on the default):

```json
{
  "renderer": "skyline",
  "componentFramework": "glass-easel",
  "navigationStyle": "custom",
  "disableScroll": true
}
```

This lets you convert one page at a time and keep the rest on WebView until they
are verified. `disableScroll: true` is common on Skyline pages because scrolling
is expected to happen inside a `scroll-view`, not on the page root.

### Revert to WebView

Remove the `renderer` and `rendererOptions` keys (and, if added only for Skyline,
`componentFramework`). Absence of `renderer` means WebView. There is no
`"renderer": "webview"` value to set — the default is implicit.

---

## rendererOptions.skyline fields

| Field | Typical value | Meaning |
|-------|---------------|---------|
| `defaultDisplayBlock` | `true` | Make `display: block` the default for views, matching WebView flow layout. Turn on to reduce layout surprises during migration. |
| `defaultContentBox` | `true` | Use `box-sizing: content-box` as the default (WebView-compatible). Many projects instead set `box-sizing: border-box` explicitly in WXSS. |
| `tagNameStyleIsolation` | `"legacy"` | Preserve legacy tag-name style isolation behavior so existing selectors keep working. |
| `disableABTest` | `true` | Pin rendering behavior; do not let A/B experiments alter the Skyline runtime. |
| `sdkVersionBegin` | `"3.0.0"` | Lowest base library that receives the Skyline renderer (Skyline's minimum). |
| `sdkVersionEnd` | `"15.255.255"` | Highest base library covered — an open-ended upper bound. |

The `sdkVersionBegin`/`sdkVersionEnd` pair scopes which client base-library
versions render with Skyline; users on older clients fall back to WebView
automatically.

---

## When to choose which

**Prefer Skyline when:**

- The UI is animation- or gesture-heavy (draggable sheets, parallax, shared-element
  transitions, complex `scroll-view` interactions).
- You want native-quality 60fps scrolling and lower memory on long lists.
- The project targets base library ≥ 3.0.0 and you can use custom navigation.

**Stay on WebView when:**

- You depend on components or CSS features Skyline does not yet support (verify each
  against the current WeChat docs before switching).
- A third-party UI library (including some Vant Weapp components) has not been
  validated on Skyline for your version.
- You need the broadest device/base-library compatibility with the least testing.

When unsure, **start on WebView** and migrate hot pages to Skyline per page.

---

## Migration cautions (WebView → Skyline)

Switching the renderer is not purely additive — some things behave differently:

1. **Layout defaults differ.** Skyline's box model and default `display` are not
   identical to WebView's. `defaultDisplayBlock` / `defaultContentBox` above soften
   this, but audit flex containers and sizing after switching.
2. **WXSS subset.** Skyline supports a narrower CSS surface than the WebView engine.
   Some selectors/properties silently no-op. Test every page visually.
3. **Component compatibility.** Not all native components and not all Vant Weapp
   components render on Skyline. Verify the specific components each page uses.
4. **Custom navigation becomes mandatory.** The native navigation bar is not drawn,
   so pages need the `navigation-bar` component and `navigationStyle: "custom"`.
5. **Scrolling model.** Page-level scrolling often moves into an explicit
   `scroll-view`; `disableScroll: true` on the page is common.

Because of 1–3, treat a WebView→Skyline switch as a change that requires
re-testing the whole app (or the migrated page), not a config edit you can land
blind.

---

## Interaction with this skill's conventions

- **rpx rule is unchanged.** Skyline still uses the 750rpx base; keep all sizing in
  `rpx` (the `navigation-bar` `px` exception still applies for native chrome).
- **Custom navigation pairing.** Skyline app-wide implies the custom `navigation-bar`
  (see `templates.md`). The two changes are usually made together.
- **app.json variants.** `templates.md` → App config includes ready-to-copy
  "Skyline (app-wide)" and default WebView `app.json` variants; use those as the
  starting point and consult this document for the rationale and gotchas.
