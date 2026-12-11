---
name: c-shader-pipeline
description: "SDL_shadercross / SPIRV-Cross 着色器管线：HLSL 到 SPIR-V/DXIL/MSL 的离线编译、SPIRV-Cross C API 构建、Docker builder stage、产物打包与运行时加载、失败排查。"
---

# 着色器管线（SDL_shadercross）

## 目标

- 单一 HLSL 源，构建阶段编译到目标平台字节码；
- 运行时只加载 `.spv` / `.dxil` / `.msl`，不在启动/每帧编译；
- Docker 镜像携带 `sdshadercross`，项目仓库只提交源与最终资源。

## 工具链

```text
HLSL ──sdshadercross──► SPIR-V (Vulkan/Linux)
                     ├─► DXIL   (D3D12/Windows)
                     └─► MSL    (Metal/macOS)
```

- `SDL_shadercross` 依赖 `SPIRV-Cross` 的 `spirv_cross_c_shared` C API 目标。
- 没有 Linux 预编译包；在 Docker builder stage 构建。
- 需要 Vulkan 时可加 `glslc` / `spirv-tools` 做验证。
- Slang 是可选替代路径；初期不启用时保留独立 builder stage 的位置。

## 构建顺序

1. 构建并安装 SPIRV-Cross，显式开启：
   - `-DSPIRV_CROSS_SHARED=ON`
   - `-DSPIRV_CROSS_CLI=ON`
   - `-DCMAKE_INSTALL_PREFIX=/usr/local`
2. 确认 `spirv_cross_c_sharedConfig.cmake` 出现在 `/usr/local/lib/cmake/`。
3. 再构建 SDL_shadercross：
   - `cmake -S ... -B ... -G Ninja -DCMAKE_BUILD_TYPE=Release`
   - 如找不到：`-Dspirv_cross_c_shared_DIR=/usr/local/lib/cmake/spirv_cross_c_shared`
4. 最终镜像只复制 `sdshadercross`、`libSDL3_shadercross*`、头文件。

## 编译命令

```bash
# Vulkan / Linux
sdshadercross -DPLATFORM_VULKAN -o shaders/gbuffer.spv shaders/gbuffer.hlsl

# Metal / macOS
sdshadercross -DPLATFORM_METAL -o shaders/gbuffer.msl shaders/gbuffer.hlsl

# D3D12 / Windows（如工具链支持）
sdshadercross -DPLATFORM_DXIL -o shaders/gbuffer.dxil shaders/gbuffer.hlsl
```

- 在 Docker 构建/发布阶段执行，产物写回 `shaders/` 或 `assets/shaders/`。
- 产物命名稳定：`<name>.<stage>.<format>`，例如 `gbuffer.frag.spv`。
- 编译失败要让构建失败，不要生成空文件或回退到旧产物。

## 资源打包

- 最终包只带目标平台需要的格式；不要把全部平台格式塞进一个包。
- 记录 shader 源、编译命令、工具版本、SPIRV-Cross 版本。
- 需要热重载时，开发镜像可带 `sdshadercross`；发布包不依赖它。
- 运行时按平台选择格式；格式不匹配要明确报错。

## 运行时加载

- 读取字节码到内存，检查大小/对齐/格式头。
- `SDL_CreateGPUShader` 指定正确的 `SDL_GPUShaderFormat` 和 stage。
- shader 创建失败要返回错误，不要继续创建 pipeline。
- 不把 HLSL 源或编译器放进发布包（除非明确需要 mod 支持）。

## 常见失败

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| `find_package(spirv_cross_c_shared)` 失败 | 未构建/安装 C API 共享库 | 开启 `SPIRV_CROSS_SHARED=ON`，检查 cmake 目录 |
| `sdshadercross` 找不到 | 只在 builder stage 构建，未 COPY | 复制二进制/库/头文件并 `ldconfig` |
| 运行时创建 shader 失败 | 平台格式不匹配 | 按平台选择 SPIR-V/DXIL/MSL |
| 画面全黑 | 顶点布局/绑定不匹配 | 对齐 shader 输入与 pipeline 描述 |
| 启动慢 | 运行时编译 HLSL | 改为构建阶段离线编译 |

## 交付检查

- [ ] 着色器源与产物分离
- [ ] 构建阶段编译，失败即失败
- [ ] 每个目标平台只带对应格式
- [ ] 记录工具版本/编译命令
- [ ] 发布包不依赖 `sdshadercross`
- [ ] 运行时格式不匹配有明确错误
