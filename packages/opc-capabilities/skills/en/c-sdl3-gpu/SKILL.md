---
name: c-sdl3-gpu
description: "SDL3 GPU API rendering conventions: device/swapchain, command buffers, graphics pipelines, buffers/textures/samplers, uploads and render passes, resource lifetimes, headless/offscreen tests and common mistakes."
---

# SDL3 GPU API rendering

## Use when

- C + SDL3 `SDL_GPU` backend (Vulkan/D3D12/Metal);
- You own pipelines/buffers/textures/command buffers at the engine layer;
- Not for simple SDL_Renderer 2D projects.

## Device and swapchain

```c
SDL_GPUDevice *device = SDL_CreateGPUDevice(
    SDL_GPU_SHADERFORMAT_SPIRV, true, NULL);
if (!device) { /* SDL_GetError() */ }

if (!SDL_ClaimWindowForGPUDevice(device, window)) { /* error */ }
```

- Pick the shader format for the target: SPIR-V on Linux/Vulkan, DXIL on Windows/D3D12, MSL on macOS/Metal.
- After `SDL_ClaimWindowForGPUDevice`, the GPU API owns presentation for that window.
- Before exit, `SDL_ReleaseWindowFromGPUDevice`, then `SDL_DestroyGPUDevice`.
- On resize/minimize, `SDL_AcquireGPUSwapchainTexture` may return NULL; never dereference it.

## Per-frame shape

```c
SDL_GPUCommandBuffer *cmd = SDL_AcquireGPUCommandBuffer(device);
if (!cmd) return false;

SDL_GPUTexture *swapchain = NULL;
Uint32 w = 0, h = 0;
if (!SDL_AcquireGPUSwapchainTexture(cmd, window, &swapchain, &w, &h)) {
    SDL_SubmitGPUCommandBuffer(cmd);
    return false;
}
if (swapchain) {
    SDL_GPURenderPass *pass = SDL_BeginGPURenderPass(cmd, &(SDL_GPURenderPassColorAttachment){
        .texture = swapchain,
        .load_op = SDL_GPU_LOADOP_CLEAR,
        .store_op = SDL_GPU_STOREOP_STORE,
        .clear_color = { 0.1f, 0.1f, 0.12f, 1.0f },
    }, 1, NULL);
    // bind pipeline / buffers / textures, draw
    SDL_EndGPURenderPass(pass);
}
if (!SDL_SubmitGPUCommandBuffer(cmd)) return false;
```

- Command buffers are short-lived; never store them across frames.
- Do not create/destroy resources inside a render pass; manage them at frame boundaries.
- Check every submit result so failures are traceable.

## Graphics pipelines

- Vertex layout, shaders, color attachment formats, depth format, blend, cull and primitive type must match.
- Pipeline creation is expensive; cache by material/state, never in the hot path.
- Shaders are offline artifacts; load bytecode at runtime.
- Describe vertex/instance buffers with `SDL_GPUVertexBufferDescription` and `input_rate`.
- Disable depth testing for alpha-blended 2D UI.

## Buffer / texture / sampler

- `SDL_CreateGPUBuffer`: declare usage (VERTEX/INDEX/UNIFORM/STORAGE/INDIRECT).
- `SDL_CreateGPUTexture`: fix format, size, mips, usage and sample count up front.
- `SDL_CreateGPUSampler`: filter, addressing and mipmap mode.
- Upload: `SDL_CreateGPUTransferBuffer` → `SDL_MapGPUTransferBuffer` → copy → unmap → copy pass.
- Do not create samplers/pipelines per frame; cache textures in the resource system.
- Release with `SDL_ReleaseGPUBuffer` / `SDL_ReleaseGPUTexture` / `SDL_ReleaseGPUSampler` / `SDL_ReleaseGPUGraphicsPipeline`.

## Resource lifetime

```text
init: create device → claim window → create pipeline/textures/buffers
frame: acquire cmd → render pass → submit
shutdown: SDL_WaitForGPUIdle → release resources → release window → destroy device
```

- Call `SDL_WaitForGPUIdle` before releasing anything the GPU may still use.
- Never release a resource referenced by an in-flight command buffer.
- Resource tables use generations to prevent double release and dangling handles.
- Roll back already-created resources when a later create fails.

## Headless/offscreen tests

- Prefer no-window tests: create the device, render to an offscreen texture, read back/compare.
- Do not make WSLg/a real window a CI prerequisite.
- Golden-image tests fix size, format, color space and sampling.
- Pure CPU logic (scene, math, serialization) must remain testable when the GPU is unavailable.
- Mark real-GPU tests separately; make them optional in CI.

## Common mistakes

- Continuing to bind/draw when the swapchain is NULL;
- creating pipelines/textures inside a render pass;
- forgetting to unmap a transfer buffer;
- wrong release order while the GPU still uses a resource;
- creating pipelines/samplers every frame;
- mismatching shader format and platform;
- depth testing a 2D UI and losing alpha;
- ignoring `SDL_SubmitGPUCommandBuffer` failures.

## Delivery checklist

- [ ] Device/window init failure has a cleanup path
- [ ] Per-frame command buffer is submitted correctly
- [ ] Pipelines/buffers/textures have clear owners
- [ ] Wait for GPU idle before release
- [ ] Headless tests run
- [ ] Shaders are offline artifacts
- [ ] NULL/minimized swapchain does not crash
- [ ] Resource-create failure rolls back
