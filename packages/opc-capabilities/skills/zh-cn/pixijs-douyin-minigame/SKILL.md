---
name: pixijs-douyin-minigame
description: "PixiJS v8 抖音小游戏平台规范：game.json/project.config.json、tt-adapter、tt API、触摸与安全区、包体/分包、tt-minigame-ide-cli 预览/上传与开发者权限。"
---

# PixiJS 抖音小游戏

## 适用

- `project.config.json` 的 `compileType` 为 `game`；
- 存在 `game.json` / `game.js` / `game.ts`；
- 使用 PixiJS v8；
- 需要发布到抖音小游戏，而不是微信小游戏或 H5。

普通抖音小程序不是本 skill 的目标；纯 H5 请用 `pixijs-game`。

## 平台结构

```text
project.config.json     # appid、compileType: game、编译设置
game.json               # 屏幕方向、导航栏、分包等
game.js                 # 入口：先 tt-adapter，再 PixiJS
tt-adapter.js           # 或等价适配层
src/                    # 游戏源码
```

## 启动顺序

```text
game.js
  -> tt-adapter
  -> PixiJS unsafe-eval 兼容（如需要）
  -> 游戏入口
```

PixiJS 启动前不能依赖浏览器 DOM/BOM。

## 关键规则

1. 使用平台全局 canvas；不要假设 `document.createElement('canvas')` 可用。
2. 使用 `tt.getSystemInfoSync()` 获取尺寸/像素比/安全区；不要写死分辨率。
3. 触摸事件使用 `tt.onTouchStart/Move/End` 或 adapter 映射；坐标必须映射到 canvas。
4. `game.json` 配置屏幕方向、导航栏、分包；包体限制按抖音规则规划。
5. `tt.onShow` / `tt.onHide` 处理暂停/恢复；ticker 暂停策略明确。
6. 音频、存储、网络使用 `tt.*`；平台调用集中在 `src/platform/douyin.ts`。
7. 真机验证优先；WebGL/filter/mask/stencil 在 Android 上重点检查。
8. 上传需要开发者权限；AppSecret、私钥、测试通道信息不要进仓库。
9. 发布前检查包体、分包、sourcemap、隐私与权限声明。
10. 与微信小游戏共享游戏逻辑时，平台差异只放 `src/platform/*`。

## 构建与发布

- 本地：抖音开发者工具；`tt-minigame-ide-cli` / `tmg` 提供 preview/upload；
- OPC：`opc-game-deploy preview/upload --project <dir>`（默认 dry-run，`--confirm` 执行）；
- 上传：`tmg upload <project> -v <version> -c <changelog>`，需要开发者权限；
- 旧版/新版包体、Unity 包体按官方 CLI 版本要求处理；
- 需要分包时评估 `@open-dy/tt-wasmsplit-ci`；
- 上传密钥、开发者凭据只放 CI/环境变量。

## 相关 skills

- `pixijs`：PixiJS v8 API
- `pixijs-game`：H5/共享游戏工程结构
- `pixijs-minigame-adapter`：微信/抖音通用适配
