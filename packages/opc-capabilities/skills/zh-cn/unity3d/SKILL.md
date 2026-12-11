---
name: unity3d
description: "Unity 6.3 LTS 项目规范：目录与 .meta/GUID、C# 脚本、场景/预制体/ScriptableObject、输入、测试、构建与 CI、包体与 Addressables，以及 Windows/macOS/CI 的 license 边界。"
---

# Unity 3D 项目规范

## 适用

- `ProjectSettings/ProjectVersion.txt`
- `Assets/`
- `Packages/manifest.json`
- `*.unity` / `*.cs` / `.sln` / `.csproj`

不适用于纯 H5/PixiJS 小游戏；也不要在 Linux 本地假装能跑 Unity 编辑器。

## 推荐结构

```text
Assets/
  Scenes/
  Scripts/
    Runtime/
    Editor/
  Prefabs/
  ScriptableObjects/
  Art/
  Audio/
Packages/manifest.json
ProjectSettings/
```

## 核心规则

1. **不要手改 `.meta` 的 GUID**；移动/重命名用 Unity 编辑器，避免引用丢失。
2. **场景/预制体是资产**：修改后运行 Unity 编译或 batchmode 校验；不要只改 YAML 文本。
3. **C# 分层**：Runtime 与 Editor 分离；Editor 脚本放 `Editor/`，不要进构建。
4. **ScriptableObject 用于配置/数据**，不要用静态单例保存全局可变状态。
5. **输入**：优先 Input System；检查 `.inputactions` 与 control scheme。
6. **物理/动画/NavMesh** 改动要给出验证方式（场景、测试、截图或 batchmode）。
7. **测试**：EditMode/PlayMode 测试放 `Assets/Tests/`；CI 可用 Unity Test Framework。
8. **构建**：明确目标平台、IL2CPP/Mono、脚本裁剪、Addressables、资源导入预算。
9. **包体**：用 Build Report 分析；纹理/音频导入设置优先于压缩产物。
10. **版本控制**：忽略 `Library/`、`Temp/`、`Logs/`、`obj/`、`Build/` 等生成目录。

## 平台与 CI

- Unity 编辑器通常 Windows/macOS；Linux 本地不作为基线。
- 本地构建需要 Unity license/激活；license 失败时转 manual 或 CI。
- 推荐 CI 使用 Windows/macOS runner + Unity license，执行：
  - `-batchmode -quit -projectPath <project> -executeMethod <BuildMethod>`
  - 或 Unity Test Framework 的 batchmode 测试。
- 不要让 bridge/本地插件持有 Unity license 或发布凭据。

## 常用 Unity skills

- `unity-csharp-scripting`
- `unity-input-system`
- `unity-physics`
- `unity-animation`
- `unity-scriptableobjects`
- `unity-tilemap-2d`
- `unity-navmesh`
- `unity-build-pipeline`
- `unity-build-size`

## 交付前检查

- [ ] 场景/预制体引用没有丢失
- [ ] C# 编译通过
- [ ] 关键玩法有测试或可复现步骤
- [ ] 目标平台构建成功
- [ ] 包体/纹理/音频在预算内
- [ ] 没有把 license/密钥写入仓库
