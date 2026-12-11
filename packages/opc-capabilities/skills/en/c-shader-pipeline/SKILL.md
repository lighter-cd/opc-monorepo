---
name: c-shader-pipeline
description: "SDL_shadercross / SPIRV-Cross shader pipeline: offline HLSL to SPIR-V/DXIL/MSL compilation, SPIRV-Cross C API build, Docker builder stage, artifact packaging/runtime loading and failure triage."
---

# Shader pipeline (SDL_shadercross)

## Goal

- One HLSL source, compiled to target bytecode at build time;
- Runtime only loads `.spv` / `.dxil` / `.msl`; never compiles at startup or per frame;
- The Docker image carries `sdshadercross`; the repo commits sources and final assets only.

## Toolchain

```text
HLSL ──sdshadercross──► SPIR-V (Vulkan/Linux)
                     ├─► DXIL   (D3D12/Windows)
                     └─► MSL    (Metal/macOS)
```

- `SDL_shadercross` depends on SPIRV-Cross's `spirv_cross_c_shared` C API target.
- There is no prebuilt Linux package; build it in a Docker builder stage.
- Add `glslc` / `spirv-tools` for Vulkan validation when needed.
- Slang is an optional alternative path; leave a separate builder stage slot even if unused initially.

## Build order

1. Build and install SPIRV-Cross with:
   - `-DSPIRV_CROSS_SHARED=ON`
   - `-DSPIRV_CROSS_CLI=ON`
   - `-DCMAKE_INSTALL_PREFIX=/usr/local`
2. Confirm `spirv_cross_c_sharedConfig.cmake` exists under `/usr/local/lib/cmake/`.
3. Build SDL_shadercross:
   - `cmake -S ... -B ... -G Ninja -DCMAKE_BUILD_TYPE=Release`
   - If not found: `-Dspirv_cross_c_shared_DIR=/usr/local/lib/cmake/spirv_cross_c_shared`
4. Copy only `sdshadercross`, `libSDL3_shadercross*` and headers into the final image.

## Compile commands

```bash
# Vulkan / Linux
sdshadercross -DPLATFORM_VULKAN -o shaders/gbuffer.spv shaders/gbuffer.hlsl

# Metal / macOS
sdshadercross -DPLATFORM_METAL -o shaders/gbuffer.msl shaders/gbuffer.hlsl

# D3D12 / Windows (when the toolchain supports it)
sdshadercross -DPLATFORM_DXIL -o shaders/gbuffer.dxil shaders/gbuffer.hlsl
```

- Run during Docker build/release; write artifacts to `shaders/` or `assets/shaders/`.
- Use stable names: `<name>.<stage>.<format>`, e.g. `gbuffer.frag.spv`.
- A compile failure must fail the build; never emit an empty file or stale artifact.

## Asset packaging

- Ship only the formats the target platform needs; do not bundle every platform format.
- Record shader source, compile command, tool version and SPIRV-Cross version.
- Development images may include `sdshadercross` for hot reload; release packages do not depend on it.
- At runtime, select the format by platform; fail clearly on mismatch.

## Runtime loading

- Read bytecode into memory; validate size/alignment/format header.
- `SDL_CreateGPUShader` with the correct `SDL_GPUShaderFormat` and stage.
- A shader-create failure returns an error; do not continue to create the pipeline.
- Do not ship HLSL sources or the compiler in release (unless mod support explicitly requires it).

## Common failures

| Symptom | Cause | Fix |
| --- | --- | --- |
| `find_package(spirv_cross_c_shared)` fails | C API shared lib not built/installed | Enable `SPIRV_CROSS_SHARED=ON`, check cmake dir |
| `sdshadercross` missing | Built only in builder stage, not copied | Copy binary/libs/headers and `ldconfig` |
| Runtime shader creation fails | Platform format mismatch | Pick SPIR-V/DXIL/MSL per platform |
| Black screen | Vertex layout/bindings mismatch | Align shader inputs with pipeline description |
| Slow startup | Compiling HLSL at runtime | Move to build-time offline compilation |

## Delivery checklist

- [ ] Shader sources and artifacts are separate
- [ ] Build-time compilation; failures fail the build
- [ ] Only the target platform format ships
- [ ] Tool versions/compile commands recorded
- [ ] Release does not depend on `sdshadercross`
- [ ] Runtime format mismatch errors clearly
