---
name: unity3d
description: "Unity 6.3 LTS project conventions: folders and .meta/GUID, C# scripts, scenes/prefabs/ScriptableObjects, input, tests, builds and CI, bundle size and Addressables, plus Windows/macOS/CI license boundaries."
---

# Unity 3D project conventions

## Use when

- `ProjectSettings/ProjectVersion.txt`
- `Assets/`
- `Packages/manifest.json`
- `*.unity` / `*.cs` / `.sln` / `.csproj`

Not for plain H5/PixiJS games; do not pretend a Linux machine can run the Unity editor locally.

## Suggested structure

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

## Core rules

1. **Never hand-edit `.meta` GUIDs**; move/rename through the Unity editor to avoid broken references.
2. **Scenes/prefabs are assets**: after edits, run a Unity compile or batchmode validation; do not only edit YAML text.
3. **C# layering**: separate Runtime and Editor; Editor scripts go in `Editor/` and must not enter builds.
4. **Use ScriptableObjects for config/data**; avoid static singletons for mutable global state.
5. **Input**: prefer the Input System; verify `.inputactions` and control schemes.
6. **Physics/animation/NavMesh** changes need a verification path (scene, tests, screenshots or batchmode).
7. **Testing**: EditMode/PlayMode tests under `Assets/Tests/`; CI can use Unity Test Framework.
8. **Builds**: state target platform, IL2CPP/Mono, stripping, Addressables and asset import budgets.
9. **Bundle size**: use the Build Report; texture/audio import settings usually matter more than post-build compression.
10. **Version control**: ignore `Library/`, `Temp/`, `Logs/`, `obj/`, `Build/` and other generated dirs.

## Platforms and CI

- Unity editor is typically Windows/macOS; Linux local is not the baseline.
- Local builds need a Unity license/activation; if activation fails, use manual/CI.
- Recommended CI: Windows/macOS runner + Unity license:
  - `-batchmode -quit -projectPath <project> -executeMethod <BuildMethod>`
  - or Unity Test Framework batchmode tests.
- Do not let the bridge/local plugins hold Unity licenses or publish credentials.

## Related Unity skills

- `unity-csharp-scripting`
- `unity-input-system`
- `unity-physics`
- `unity-animation`
- `unity-scriptableobjects`
- `unity-tilemap-2d`
- `unity-navmesh`
- `unity-build-pipeline`
- `unity-build-size`

## Delivery checklist

- [ ] no missing scene/prefab references
- [ ] C# compiles
- [ ] critical gameplay has tests or reproducible steps
- [ ] target-platform build succeeds
- [ ] bundle/texture/audio within budget
- [ ] no license/keys committed
