---
name: pixijs-wechat-minigame
description: "PixiJS v8 微信小游戏平台规范：game.js/game.json/project.config.json、weapp-adapter、GameGlobal/wx API、触摸与安全区、包体/分包、开发者工具与 miniprogram-ci 预览/上传。"
---

# PixiJS 微信小游戏

## 适用

- `project.config.json` 的 `compileType` 为 `game`；
- 存在 `game.json` / `game.js` / `game.ts`；
- 使用 PixiJS v8；
- 需要发布到微信小游戏，而不是普通小程序或 H5。

普通微信小程序请用 `wx-native-builder`；纯 H5 请用 `pixijs-game`。

## 平台结构

```text
project.config.json     # appid、compileType: game、编译设置
game.json               # 屏幕方向、导航栏、分包等
game.js                 # 入口：先 adapter，再 PixiJS
js/libs/weapp-adapter/  # 或等价 adapter
src/                    # 游戏源码
```

## 启动顺序

```text
game.js
  -> weapp-adapter
  -> PixiJS unsafe-eval 兼容（如需要）
  -> 游戏入口
```

PixiJS 启动前不能依赖浏览器 DOM/BOM。

## 关键规则

1. 使用平台全局 canvas，不要假设 `document.createElement('canvas')` 可用。
2. `game.json` 配置屏幕方向、导航栏、分包；真机验证安全区。
3. `wx.getSystemInfoSync()` 获取尺寸/像素比；不要写死 750/1334。
4. 触摸事件用 `wx.onTouchStart/Move/End` 或 adapter 映射；点击坐标必须映射到 canvas。
5. 资源放包内或微信 CDN；主包/分包/总包限制要提前规划。
6. `wx.onShow` / `wx.onHide` 处理暂停/恢复；`app.ticker` 暂停策略明确。
7. 音频/存储/网络使用 `wx.*`；不要在游戏逻辑里散落平台 API，放到 `src/platform/wechat.ts`。
8. 上传密钥、AppSecret、IP 白名单只放环境变量/CI；不要进仓库。
9. 真机验证优先于开发者工具；WebGL/stencil/filter/mask 在 Android 上重点检查。
10. 发布前检查包体、分包、sourcemap、隐私与权限声明。

## 构建与发布

- 本地：微信开发者工具 CLI（`cli open` / `cli preview` / `cli upload`）；
- OPC：`opc-game-deploy preview/upload --project <dir>`（默认 dry-run，`--confirm` 执行）；
- CI：`miniprogram-ci`，`type: miniGame`；
- 上传需要代码上传密钥 + IP 白名单；
- 体验版/提审/发布仍在微信后台人工完成。

## 相关 skills

- `pixijs`：PixiJS v8 API
- `pixijs-game`：H5 游戏工程结构
- `pixijs-minigame-adapter`：微信/抖音通用适配
