---
name: pixijs-game
description: "PixiJS v8 H5 游戏工程规范：项目结构、固定步长、场景切换、资源加载、输入、音频、存档、性能与 Playwright 冒烟测试。用于 H5 浏览器游戏；具体 PixiJS API 先读 pixijs 技能。"
---

# PixiJS v8 H5 游戏工程

## 适用

- `package.json` 依赖 `pixi.js` 8.x；
- Vite/Webpack 构建的 H5 游戏；
- 需要把画面、游戏逻辑、输入、资源、UI 分层，而不是把所有代码写进 `main.ts`。

不适用：

- 微信/抖音小游戏 → 先读 `pixijs-minigame-adapter`；
- 非游戏 PixiJS（图表、编辑器）→ 直接用官方 `pixijs` 技能。

## 推荐结构

```text
src/
  main.ts               # 只做启动：init app、加载首屏、启动 loop
  game/
    Game.ts             # 游戏状态与主循环
    scenes/             # 场景/界面切换
    systems/            # 输入、音频、存档、碰撞等
  render/
    layers.ts           # world / fx / hud 容器
    assets.ts           # Assets manifest / bundle
  platform/
    web.ts              # H5 平台适配入口
```

## 核心规则

1. **v8 异步启动**：`const app = new Application(); await app.init({...})`，再操作 `app.stage` / `app.canvas`。
2. **一个主循环**：游戏逻辑放在 `app.ticker.add((ticker) => ...)`，用 `deltaMS / 1000` 或 `deltaTime` 做时间缩放；不要每个对象自己起 `setInterval`。
3. **固定步长**：物理/确定性逻辑用固定时间步累加；渲染插值单独处理。
4. **场景切换**：每个场景管理自己的容器、资源和事件；切换时 `destroy({ children: true })` 并 `Assets.unload()` 不再使用的资源。
5. **资源**：优先 `Assets.init` + manifest/bundle；`Texture.from(url)` 在 v8 只读缓存，必须先 `await Assets.load(url)`。
6. **输入**：监听对象设置 `eventMode = 'static'`；拖拽用 `globalpointermove`，结束监听 `pointerup` / `pointerupoutside`。
7. **HUD**：world / fx / hud 分 Container，HUD 最后添加；不要每帧重建 Graphics。
8. **存档**：版本化 JSON + 原子写入；不要把运行时对象直接序列化。
9. **性能**：先测 CPU/GPU/绘制调用；稳定 Graphics 用变换动画，不要每帧 `clear()+redraw`；大量静态背景用 `isRenderGroup` 或缓存纹理。
10. **验证**：`npm run build` / `npx tsc --noEmit` + Playwright 冒烟；暴露 `window.app` 便于检查 `renderer.name`、stage 数量、ticker 状态。

## 交付前检查

- [ ] `await app.init()` 完成后再访问 `app.renderer` / `app.canvas`
- [ ] 窗口 resize 后布局正确
- [ ] 暂停/切后台时 ticker 行为明确
- [ ] 场景切换释放旧资源
- [ ] 关键路径有冒烟测试或可复现步骤
- [ ] 没有把密钥写入前端或仓库

## 相关 skills

- `pixijs`：PixiJS v8 API、Assets、Container、Sprite、Ticker、事件、滤镜、性能细节
- `pixijs-minigame-adapter`：微信/抖音小游戏适配
- `playwright-e2e`：浏览器 E2E 测试
