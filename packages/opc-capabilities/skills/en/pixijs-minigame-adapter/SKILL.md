---
name: pixijs-minigame-adapter
description: "Adapt PixiJS v8 games to WeChat/Douyin mini games: adapter order, no DOM, canvas, assets, touch, unsafe-eval, bundle limits and platform API differences. For mini games, not plain H5."
---

# PixiJS mini-game adaptation (WeChat/Douyin)

## Core facts

Mini-game runtimes do not provide browser DOM/BOM:

- no standard `window` / `document` / `Image` / `XMLHttpRequest`;
- entry is `game.js`, rendering goes through the platform global canvas;
- load the platform adapter before loading/booting PixiJS.

## Adapter order

```text
game.js
  -> platform adapter (weapp-adapter / tt-adapter or equivalent)
  -> PixiJS unsafe-eval / compatibility patch (if needed)
  -> game entry (PixiJS Application)
```

The order matters: if PixiJS touches DOM/Canvas globals before the adapter, it fails.

## Required checks

1. **canvas**: use the platform global canvas; do not create a second main canvas with `createElement`.
2. **size/pixel ratio**: compute logical size and `resolution` from platform system info; handle safe areas/notches.
3. **touch**: ensure `TouchEvent` is exposed globally and pointer coordinates map to the canvas.
4. **`getBoundingClientRect`**: PixiJS interaction depends on it; the adapter must return the full-screen rect.
5. **`unsafe-eval`**: if the mini game blocks `eval`/`new Function`, use PixiJS's unsafe-eval compatibility path or avoid that code.
6. **textures/assets**: use `Assets` with package-local assets; verify adapter XHR/file reads support relative paths.
7. **audio**: WebAudio/HTMLAudio support is limited; define a fallback.
8. **`Intl`**: some mini-game runtimes lack `Intl`; PixiJS 3D or dependencies may fail.
9. **WebGL**: Android mini games may differ on stencil, extensions and framebuffer support; verify filters/masks/Graphics on device.
10. **bundle size**: respect main/subpackage/total limits; move large assets to subpackages.

## Platform differences

| Capability | WeChat mini game | Douyin mini game |
| --- | --- | --- |
| Global API | `wx` / `GameGlobal` | `tt` |
| Adapter | `weapp-adapter` | `tt-adapter` |
| Preview/upload | WeChat DevTools CLI / `miniprogram-ci` | `tt-minigame-ide-cli` / Douyin DevTools |
| Bundle rules | WeChat limits | Douyin limits |

## Build and release

- local preview: official DevTools CLI;
- CI preview/upload: `miniprogram-ci` (WeChat) / `tt-minigame-ide-cli` (Douyin);
- upload keys, IP allowlists and developer permissions stay in env/CI secrets;
- never put AppSecret/private keys in the repository;
- verify on device/emulator; static checks do not replace runtime testing.

## Dual-target with H5

Share game code:

```text
src/game/          # pure logic, avoid platform APIs
src/platform/web.ts
src/platform/wechat.ts
src/platform/douyin.ts
```

Platform entries handle canvas, system info, touch, audio, storage, network and lifecycle. Keep `wx.*` / `tt.*` out of game logic.

## Related skills

- `pixijs`: PixiJS v8 APIs and pitfalls
- `pixijs-game`: H5 game structure
