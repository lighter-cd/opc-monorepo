---
name: c-sdl3-engine
description: "纯 C + SDL3 图形引擎工程规范：分层边界、所有权与 arena、初始化和错误路径、帧循环、GPU 资源生命周期、C# 原子语义边界、Docker 化开发与严格质量门槛。"
---

# 纯 C + SDL3 图形引擎

## 适用

- C99/C11，CMake + Ninja，SDL3 作为窗口/输入/GPU 原语层；
- 纯 C 渲染管线、游戏/引擎核心、无头测试；
- C# 只作为 MMOARPG 等上层原子语义边界，不把引擎逻辑搬进 C#；
- 不适用于 C++ 模板/RAII 项目；C++ 规则另建 skill。

## 分层

```text
platform/     SDL3 初始化、窗口、输入、文件、时间
gpu/          SDL_GPU device/pipeline/buffer/texture/sampler
render/       帧图、材质、剔除、合批、后处理
scene/        实体/组件、变换、资源句柄
sim/          确定性逻辑、固定步长
app/          启动、主循环、模式切换
tests/        CTest、无头、黄金图像
```

- 引擎核心不依赖 C#；C# 只通过稳定的 C ABI 读写原子状态。
- 不把 SDL 类型泄漏到上层业务；用自有句柄/描述符隔离。
- 模块之间通过显式结构体/数组传递，不通过全局可变单例。
- 渲染与模拟解耦：模拟固定步长，渲染可插值。

## 语言与编译

- C11（`-std=c11 -pedantic`）；如果项目坚持 C99，保持 `-std=c99 -pedantic`。
- 所有构建：`-Wall -Wextra -Wpedantic`；Debug 加 `-Werror`。
- Debug：`-g -O1 -fno-omit-frame-pointer -fsanitize=address,undefined`。
- Release：`-O2 -D_FORTIFY_SOURCE=2 -fstack-protector-strong -fPIE`，不带 sanitizer。
- `CMAKE_EXPORT_COMPILE_COMMANDS=ON`，供 clang-tidy/IDE 使用。
- 不提交 `build/`、`compile_commands.json`、`*.spv` 的中间产物（最终资源除外）。

## 内存与所有权

- 优先 arena/池；模块初始化时一次性分配，帧内不频繁 `malloc/free`。
- 每个 `create/init` 必须有对应的 `destroy/shutdown`，且可重复调用安全。
- 句柄用 `{ uint32_t index; uint32_t generation; }`，避免悬空指针。
- 数组边界、整数溢出、`size_t` 乘法必须显式检查。
- 不使用递归；需要遍历时用显式栈/队列，保证栈可预测。
- 所有分配失败都要走错误路径；不要假设 `malloc` 成功。
- 错误返回用 `bool` + 输出参数或错误码；不要用异常/长跳转。

## 初始化与错误路径

```c
bool engine_init(Engine *e, const EngineConfig *cfg);
void engine_shutdown(Engine *e);
```

- 初始化顺序：日志 → 平台 → 窗口 → GPU device → 资源 → 场景。
- 失败时按逆序清理；用 `goto cleanup` 只在同一函数内，且每个标签只做一件事。
- `SDL_Init`/`SDL_CreateGPUDevice`/`SDL_CreateWindow` 返回值必须检查。
- 错误信息带上下文：阶段、对象、`SDL_GetError()`；不要吞错。
- 不在错误路径里调用可能失败的清理函数；清理要幂等。

## 帧循环

```c
while (running) {
    input_poll(&input);
    sim_step(&sim, fixed_dt);
    render_frame(&render, &sim, alpha);
    present(&render);
}
```

- 固定模拟步长，渲染插值；避免可变 dt 破坏确定性。
- 每帧有明确阶段：输入 → 模拟 → 渲染 → 提交 → 呈现。
- GPU 资源创建/销毁放到帧边界，不在渲染 pass 中间做重分配。
- 窗口最小化/交换链为空时仍要正确提交并返回，不崩溃。
- 退出：等待 GPU idle → 释放 GPU 资源 → 销毁 device/window → `SDL_Quit`。

## SDL3 GPU 资源

- 每个 buffer/texture/sampler/pipeline 都有所有者；不要跨帧共享可变上传缓冲。
- 上传用 transfer buffer + copy pass；映射后必须 unmap。
- 释放顺序：先等待 GPU idle，再释放 pipeline/buffer/texture，最后 device。
- 不在热路径创建 pipeline；按材质/状态缓存。
- 着色器在构建阶段编译成 SPIR-V/DXIL/MSL，运行时只加载产物。
- 无头/离屏测试优先；窗口显示是集成阶段附加项。

## 与 C# 的边界

- C ABI 只暴露 POD 结构体、句柄、`extern "C"` 风格函数；不要暴露 STL/复杂宏。
- 上层只提交命令/读取快照；不要在 C# 里做渲染资源生命周期管理。
- 跨边界字符串用 `const char *` + 长度；所有权写清楚。
- 每个边界调用有版本号/能力查询，避免布局漂移。

## 质量门槛

- Debug + ASan/UBSan 通过是合并最低门槛，不是“编译通过”。
- Valgrind 对关键路径补充扫描；ASan 无法复现时使用。
- clang-tidy (`bugprone-*`, `cert-*`, `clang-analyzer-*`) + cppcheck 进 CI。
- 所有测试在 Docker 内运行；宿主机不安装编译器/库。
- 不允许“先合并，ASan 以后修”。

## 目录建议

```text
CMakeLists.txt
CMakePresets.json
docker/Dockerfile
src/main.c
src/platform/
src/gpu/
src/render/
src/scene/
src/sim/
include/
tests/
shaders/
assets/
```

## 交付检查

- [ ] `-Wall -Wextra -Wpedantic` 干净，Debug `-Werror`
- [ ] Debug ASan/UBSan 通过
- [ ] Valgrind 关键路径无泄漏
- [ ] clang-tidy/cppcheck 通过
- [ ] Docker 内可重复构建
- [ ] 无头测试可运行
- [ ] GPU 资源释放顺序正确
- [ ] 着色器为离线编译产物
- [ ] C# 边界只传 POD/句柄
