---
name: pixijs-game
description: "PixiJS v8 H5 game conventions: project structure, fixed timestep, scene switching, assets, input, audio, saves, performance and Playwright smoke tests. Use with the pixijs skill for API details."
---

# PixiJS v8 H5 game engineering

## Use when

- `package.json` depends on `pixi.js` 8.x;
- the project is an H5 browser game built with Vite/Webpack;
- you want rendering, game logic, input, assets and UI separated instead of one large `main.ts`.

Not for:

- WeChat/Douyin mini games → use `pixijs-minigame-adapter` first;
- non-game PixiJS apps (charts, editors) → use the official `pixijs` skill directly.

## Suggested structure

```text
src/
  main.ts               # bootstrap only: init app, load first screen, start loop
  game/
    Game.ts             # game state and main loop
    scenes/             # scene/UI transitions
    systems/            # input, audio, save, collision, ...
  render/
    layers.ts           # world / fx / hud containers
    assets.ts           # Assets manifest / bundles
  platform/
    web.ts              # H5 platform entry
```

## Core rules

1. **Async v8 boot**: `const app = new Application(); await app.init({...})` before touching `app.stage` / `app.canvas`.
2. **One main loop**: game logic in `app.ticker.add((ticker) => ...)`; scale with `deltaMS / 1000` or `deltaTime`. Do not start a `setInterval` per object.
3. **Fixed timestep** for physics/deterministic logic; interpolate rendering separately.
4. **Scene switching**: each scene owns its containers, assets and events; on exit `destroy({ children: true })` and `Assets.unload()` unused assets.
5. **Assets**: prefer `Assets.init` + manifest/bundles; `Texture.from(url)` is cache-only in v8, so `await Assets.load(url)` first.
6. **Input**: set `eventMode = 'static'` on listening objects; drag with `globalpointermove`, end on `pointerup` / `pointerupoutside`.
7. **HUD**: separate world / fx / hud containers; add HUD last; do not rebuild Graphics every frame.
8. **Saves**: versioned JSON + atomic writes; never serialize runtime objects directly.
9. **Performance**: measure CPU/GPU/draw calls first; animate stable Graphics by transforms; avoid `clear()+redraw` per frame; use render groups or cached textures for large static layers.
10. **Verify**: `npm run build` / `npx tsc --noEmit` plus a Playwright smoke test; expose `window.app` to inspect `renderer.name`, stage children and ticker state.

## Delivery checklist

- [ ] `await app.init()` completed before reading `app.renderer` / `app.canvas`
- [ ] layout correct after window resize
- [ ] pause/background ticker behavior defined
- [ ] old scene resources released
- [ ] smoke test or reproducible manual steps for critical paths
- [ ] no secrets in frontend or repository

## Related skills

- `pixijs`: PixiJS v8 APIs, Assets, Container, Sprite, Ticker, events, filters, performance
- `pixijs-minigame-adapter`: WeChat/Douyin mini-game adaptation
- `playwright-e2e`: browser E2E tests
