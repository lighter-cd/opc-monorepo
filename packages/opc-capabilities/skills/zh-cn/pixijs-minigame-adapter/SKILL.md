---
name: pixijs-minigame-adapter
description: "把 PixiJS v8 游戏适配到微信/抖音小游戏：adapter 顺序、无 DOM 环境、canvas、资源加载、触摸事件、unsafe-eval、包体与平台 API 差异。用于小游戏，不用于纯 H5。"
---

# PixiJS 小游戏适配（微信/抖音）

## 核心事实

小游戏运行时没有浏览器 DOM/BOM：

- 没有 `window` / `document` / `Image` / `XMLHttpRequest` 的标准实现；
- 入口是 `game.js`，画面只通过全局 canvas；
- 需要先引入平台 adapter，再加载/启动 PixiJS。

## 适配顺序

```text
game.js
  -> 平台 adapter（weapp-adapter / tt-adapter 或等价实现）
  -> PixiJS 的 unsafe-eval / 兼容补丁（如需要）
  -> 游戏入口（PixiJS Application）
```

顺序不能反：PixiJS 启动前如果访问 DOM/Canvas 全局，会直接报错。

## 必需检查

1. **canvas**：使用平台提供的全局 canvas，不要重新 `createElement('canvas')` 当作主画布。
2. **尺寸/像素比**：用平台系统信息计算逻辑尺寸和 `resolution`，处理安全区/刘海。
3. **触摸**：`TouchEvent` 是否暴露到全局；点击坐标是否正确映射到 canvas。
4. **`getBoundingClientRect`**：PixiJS 交互依赖它；adapter 必须返回全屏矩形。
5. **`unsafe-eval`**：小游戏禁用 `eval`/`new Function` 时，需要引入 PixiJS 的 unsafe-eval 兼容方案，或避免相关路径。
6. **纹理/资源**：使用 `Assets` 加载本地包内资源；确认 adapter 的 XHR/文件读取支持相对路径。
7. **音频**：WebAudio / HTMLAudio 能力有限，准备降级策略。
8. **`Intl`**：部分小游戏环境缺少 `Intl`；PixiJS 3D/某些依赖可能因此失败。
9. **WebGL**：Android 小游戏对 stencil、扩展、framebuffer 的支持可能与浏览器不同；滤镜/Mask/Graphics 需要真机验证。
10. **包体**：主包/分包/总包限制；大资源放分包，按平台规则配置。

## 平台差异

| 能力 | 微信小游戏 | 抖音小游戏 |
| --- | --- | --- |
| 全局对象 | `wx` / `GameGlobal` | `tt` |
| Adapter | `weapp-adapter` | `tt-adapter` |
| 预览/上传 | 微信开发者工具 CLI / `miniprogram-ci` | `tt-minigame-ide-cli` / 抖音开发者工具 |
| 包体/分包 | 微信规则 | 抖音规则 |

## 构建与发布

- 本地预览：官方开发者工具 CLI；
- CI/preview/upload：`miniprogram-ci`（微信）/ `tt-minigame-ide-cli`（抖音）；
- 上传密钥、IP 白名单、开发者权限只放环境变量或 CI secret；
- 不要把 AppSecret/私钥写入仓库；
- 上传前必须真机/模拟器验证，静态检查不能代替运行验证。

## H5 双端

同一套游戏代码可以共享：

```text
src/game/          # 纯逻辑，尽量不访问平台 API
src/platform/web.ts
src/platform/wechat.ts
src/platform/douyin.ts
```

平台入口只处理：canvas、系统信息、触摸、音频、存储、网络、生命周期。游戏逻辑不要直接散落 `wx.*` / `tt.*`。

## 相关 skills

- `pixijs`：PixiJS v8 API 与常见陷阱
- `pixijs-game`：H5 游戏工程结构
