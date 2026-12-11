---
name: pixijs-douyin-minigame
description: "PixiJS v8 Douyin mini-game platform guide: game.json/project.config.json, tt-adapter, tt APIs, touch and safe area, bundle/subpackages, tt-minigame-ide-cli preview/upload and developer permissions."
---

# PixiJS Douyin mini game

## Use when

- `project.config.json` has `compileType: game`;
- `game.json` / `game.js` / `game.ts` exists;
- the game uses PixiJS v8;
- the target is Douyin mini game, not WeChat mini game or H5.

This is not for normal Douyin mini programs; for plain H5 use `pixijs-game`.

## Project shape

```text
project.config.json     # appid, compileType: game, build settings
game.json               # orientation, navigation, subpackages
game.js                 # entry: tt-adapter first, then PixiJS
tt-adapter.js           # or equivalent adapter
src/                    # game source
```

## Boot order

```text
game.js
  -> tt-adapter
  -> PixiJS unsafe-eval compatibility (if needed)
  -> game entry
```

PixiJS must not depend on browser DOM/BOM before the adapter is loaded.

## Key rules

1. Use the platform global canvas; do not assume `document.createElement('canvas')`.
2. Read size/pixel ratio/safe area from `tt.getSystemInfoSync()`; do not hardcode resolution.
3. Use `tt.onTouchStart/Move/End` or the adapter's touch mapping; coordinates must map to the canvas.
4. Configure orientation/navigation/subpackages in `game.json`; plan bundle limits per Douyin rules.
5. Handle `tt.onShow` / `tt.onHide`; define ticker pause/resume behavior.
6. Use `tt.*` for audio/storage/network; keep platform calls in `src/platform/douyin.ts`.
7. Prefer real-device verification; check WebGL/filter/mask/stencil on Android.
8. Upload requires developer permissions; AppSecret, private keys and test-channel data stay out of the repository.
9. Before release check bundle size, subpackages, sourcemaps, privacy and permission declarations.
10. When sharing game logic with WeChat, keep platform differences only in `src/platform/*`.

## Build and release

- Local: Douyin DevTools; `tt-minigame-ide-cli` / `tmg` provides preview/upload;
- OPC: `opc-game-deploy preview/upload --project <dir>` (dry-run by default; `--confirm` to execute);
- Upload: `tmg upload <project> -v <version> -c <changelog>`; requires developer permissions;
- Legacy/new package formats and Unity packages follow the official CLI version requirements;
- Evaluate `@open-dy/tt-wasmsplit-ci` when subpackages are needed;
- Upload keys and developer credentials stay in CI/env.

## Related skills

- `pixijs`: PixiJS v8 APIs
- `pixijs-game`: H5/shared game structure
- `pixijs-minigame-adapter`: shared WeChat/Douyin adaptation
