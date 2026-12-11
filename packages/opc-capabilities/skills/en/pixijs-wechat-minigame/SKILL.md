---
name: pixijs-wechat-minigame
description: "PixiJS v8 WeChat mini-game platform guide: game.js/game.json/project.config.json, weapp-adapter, GameGlobal/wx APIs, touch and safe area, bundle/subpackages, DevTools and miniprogram-ci preview/upload."
---

# PixiJS WeChat mini game

## Use when

- `project.config.json` has `compileType: game`;
- `game.json` / `game.js` / `game.ts` exists;
- the game uses PixiJS v8;
- the target is WeChat mini game, not a normal mini program or H5.

For a normal mini program use `wx-native-builder`; for plain H5 use `pixijs-game`.

## Project shape

```text
project.config.json     # appid, compileType: game, build settings
game.json               # orientation, navigation, subpackages
game.js                 # entry: adapter first, then PixiJS
js/libs/weapp-adapter/  # or equivalent adapter
src/                    # game source
```

## Boot order

```text
game.js
  -> weapp-adapter
  -> PixiJS unsafe-eval compatibility (if needed)
  -> game entry
```

PixiJS must not depend on browser DOM/BOM before the adapter is loaded.

## Key rules

1. Use the platform global canvas; do not assume `document.createElement('canvas')`.
2. Configure orientation/navigation/subpackages in `game.json`; verify safe areas on device.
3. Read size/pixel ratio from `wx.getSystemInfoSync()`; do not hardcode 750/1334.
4. Use `wx.onTouchStart/Move/End` or the adapter's touch mapping; pointer coordinates must map to the canvas.
5. Plan main/subpackage/total bundle limits before adding assets.
6. Handle `wx.onShow` / `wx.onHide`; define ticker pause/resume behavior.
7. Use `wx.*` for audio/storage/network; keep platform calls in `src/platform/wechat.ts`.
8. Upload keys, AppSecret and IP allowlists stay in env/CI; never commit them.
9. Prefer real-device verification; check WebGL/stencil/filter/mask on Android.
10. Before release check bundle size, subpackages, sourcemaps, privacy and permission declarations.

## Build and release

- Local: WeChat DevTools CLI (`cli open` / `cli preview` / `cli upload`);
- OPC: `opc-game-deploy preview/upload --project <dir>` (dry-run by default; `--confirm` to execute);
- CI: `miniprogram-ci` with `type: miniGame`;
- Upload requires a code upload key and IP allowlist;
- Trial/review/release stay manual in the WeChat console.

## Related skills

- `pixijs`: PixiJS v8 APIs
- `pixijs-game`: H5 game structure
- `pixijs-minigame-adapter`: shared WeChat/Douyin adaptation
