---
name: c-sdl3-gpu
description: "SDL3 GPU API 渲染规范：device/swapchain、command buffer、graphics pipeline、buffer/texture/sampler、上传与 render pass、资源生命周期、无头/离屏测试和常见错误。"
---

# SDL3 GPU API 渲染

## 适用

- C + SDL3 的 `SDL_GPU` 后端（Vulkan/D3D12/Metal）；
- 需要自己管理 pipeline/buffer/texture/command buffer 的引擎层；
- 不适用于只看 SDL_Renderer 的 2D 小项目。

## 设备与交换链

```c
SDL_GPUDevice *device = SDL_CreateGPUDevice(
    SDL_GPU_SHADERFORMAT_SPIRV, true, NULL);
if (!device) { /* SDL_GetError() */ }

if (!SDL_ClaimWindowForGPUDevice(device, window)) { /* error */ }
```

- 选择 shader format 与目标平台一致：Linux/Vulkan 用 SPIR-V，Windows/D3D12 用 DXIL，macOS/Metal 用 MSL。
- `SDL_ClaimWindowForGPUDevice` 成功后，窗口的呈现由 GPU API 管理。
- 退出前 `SDL_ReleaseWindowFromGPUDevice`，再 `SDL_DestroyGPUDevice`。
- 交换链大小变化/最小化时，`SDL_AcquireGPUSwapchainTexture` 可能返回 NULL；不要解引用。

## 每帧结构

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

- command buffer 是短生命周期对象；不要跨帧保存。
- 渲染 pass 内不创建/销毁资源；资源在帧边界管理。
- 每次 submit 检查返回值；失败要能定位。

## 图形管线

- 顶点布局、shader、颜色附件格式、深度格式、混合、剔除、图元类型必须匹配。
- pipeline 创建成本高；按材质/状态缓存，不在热路径创建。
- shader 用离线编译产物；运行时只加载字节码。
- 顶点/实例缓冲用 `SDL_GPUVertexBufferDescription` 描述 `input_rate`。
- 深度测试与 alpha blending 的 2D UI 要关闭深度测试。

## Buffer / Texture / Sampler

- `SDL_CreateGPUBuffer`：明确 usage（VERTEX/INDEX/UNIFORM/STORAGE/INDIRECT）。
- `SDL_CreateGPUTexture`：格式、尺寸、mip、usage、sample count 一次定好。
- `SDL_CreateGPUSampler`：过滤、寻址、mipmap 模式。
- 上传：`SDL_CreateGPUTransferBuffer` → `SDL_MapGPUTransferBuffer` → 拷贝 → unmap → copy pass 上传。
- 不要每帧新建 sampler/pipeline；texture 按资源系统缓存。
- 释放：`SDL_ReleaseGPUBuffer` / `SDL_ReleaseGPUTexture` / `SDL_ReleaseGPUSampler` / `SDL_ReleaseGPUGraphicsPipeline`。

## 资源生命周期

```text
init: create device → claim window → create pipeline/textures/buffers
frame: acquire cmd → render pass → submit
shutdown: SDL_WaitForGPUIdle → release resources → release window → destroy device
```

- 释放任何被 GPU 使用的资源前先 `SDL_WaitForGPUIdle`。
- 不要释放仍被 in-flight command buffer 引用的资源。
- 句柄/资源表要有 generation，避免 double release 和悬空。
- 每次创建失败都要回滚已创建的资源。

## 无头/离屏测试

- 无窗口测试优先：创建 device，渲染到 offscreen texture，再读回/比较。
- 不要依赖 WSLg/真实窗口作为 CI 前置条件。
- 黄金图像测试固定尺寸、格式、颜色空间和采样。
- GPU 不可用时，纯 CPU 逻辑（场景、数学、序列化）仍应能测试。
- 需要真实 GPU 的测试单独标记，CI 可选。

## 常见错误

- 交换链为 NULL 时继续绑定/绘制；
- 在 render pass 中创建 pipeline/texture；
- 忘记 unmap transfer buffer；
- 释放顺序错误，导致 GPU 仍在使用资源；
- 每帧创建 pipeline/sampler；
- shader format 与平台不匹配；
- 2D UI 开启深度测试导致半透明被丢弃；
- 不检查 `SDL_SubmitGPUCommandBuffer` 返回值。

## 交付检查

- [ ] device/window 初始化失败有清理路径
- [ ] 每帧 command buffer 正确提交
- [ ] pipeline/buffer/texture 有明确所有者
- [ ] 释放前等待 GPU idle
- [ ] 无头测试可运行
- [ ] shader 为离线编译产物
- [ ] 交换链为空/最小化不崩溃
- [ ] 资源创建失败能回滚
