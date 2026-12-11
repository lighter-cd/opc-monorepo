---
name: c-sdl3-engine
description: "Pure C + SDL3 graphics engine conventions: layering, ownership and arenas, init/error paths, frame loop, GPU resource lifetimes, the C# atomic-semantics boundary, Dockerized development and strict quality gates."
---

# Pure C + SDL3 graphics engine

## Use when

- C99/C11 with CMake + Ninja, using SDL3 for window/input/GPU primitives;
- A pure C render pipeline, game/engine core or headless tests;
- C# is only the upper atomic-semantics boundary (e.g. MMOARPG), not where engine logic lives;
- Not for C++ template/RAII projects; create a separate C++ skill for those.

## Layering

```text
platform/     SDL3 init, window, input, files, time
gpu/          SDL_GPU device/pipeline/buffer/texture/sampler
render/       frame graph, materials, culling, batching, post-processing
scene/        entities/components, transforms, resource handles
sim/          deterministic logic, fixed step
app/          startup, main loop, mode switches
tests/        CTest, headless, golden images
```

- The engine core does not depend on C#; C# reads/writes atomic state through a stable C ABI.
- Do not leak SDL types upward; wrap them in your own handles/descriptors.
- Pass explicit structs/arrays between modules, not mutable global singletons.
- Decouple simulation and rendering: fixed-step simulation, interpolated rendering.

## Language and compilation

- C11 (`-std=c11 -pedantic`); if the project stays on C99, use `-std=c99 -pedantic`.
- All builds: `-Wall -Wextra -Wpedantic`; Debug adds `-Werror`.
- Debug: `-g -O1 -fno-omit-frame-pointer -fsanitize=address,undefined`.
- Release: `-O2 -D_FORTIFY_SOURCE=2 -fstack-protector-strong -fPIE`, no sanitizers.
- `CMAKE_EXPORT_COMPILE_COMMANDS=ON` for clang-tidy/IDE.
- Do not commit `build/`, `compile_commands.json` or intermediate `*.spv` (final assets are fine).

## Memory and ownership

- Prefer arenas/pools; allocate at module init, avoid per-frame `malloc/free`.
- Every `create/init` needs a matching `destroy/shutdown` that is safe to call twice.
- Use generation handles `{ uint32_t index; uint32_t generation; }` to avoid dangling pointers.
- Check array bounds, integer overflow and `size_t` multiplication explicitly.
- No recursion; use an explicit stack/queue so stack usage is predictable.
- Every allocation failure has an error path; never assume `malloc` succeeds.
- Return `bool` + out-params or error codes; no exceptions/longjmp.

## Init and error paths

```c
bool engine_init(Engine *e, const EngineConfig *cfg);
void engine_shutdown(Engine *e);
```

- Init order: logging → platform → window → GPU device → resources → scene.
- On failure unwind in reverse order; use `goto cleanup` only within one function, one action per label.
- Check `SDL_Init`/`SDL_CreateGPUDevice`/`SDL_CreateWindow` return values.
- Errors include stage, object and `SDL_GetError()`; never swallow them.
- Cleanup must be idempotent; do not call fallible operations on the error path.

## Frame loop

```c
while (running) {
    input_poll(&input);
    sim_step(&sim, fixed_dt);
    render_frame(&render, &sim, alpha);
    present(&render);
}
```

- Fixed simulation step with render interpolation; variable dt breaks determinism.
- Explicit phases per frame: input → simulate → render → submit → present.
- Create/destroy GPU resources at frame boundaries, not mid-pass.
- Handle minimized windows/NULL swapchain by submitting correctly and returning.
- Exit: wait for GPU idle → release GPU resources → destroy device/window → `SDL_Quit`.

## SDL3 GPU resources

- Every buffer/texture/sampler/pipeline has an owner; do not share mutable upload buffers across frames.
- Upload via transfer buffer + copy pass; always unmap.
- Release order: wait for GPU idle, then pipelines/buffers/textures, then the device.
- Do not create pipelines in the hot path; cache by material/state.
- Compile shaders to SPIR-V/DXIL/MSL at build time; load artifacts at runtime.
- Prefer headless/offscreen tests; window display is an integration-stage extra.

## C# boundary

- The C ABI exposes only POD structs, handles and `extern "C"`-style functions; no STL/complex macros.
- Upper layers submit commands/read snapshots; do not manage render-resource lifetimes from C#.
- Strings cross the boundary as `const char *` + length; document ownership.
- Every boundary call has a version/capability query to avoid layout drift.

## Quality gates

- Debug + ASan/UBSan passing is the merge floor, not "it compiles".
- Valgrind supplements critical paths when ASan cannot reproduce.
- clang-tidy (`bugprone-*`, `cert-*`, `clang-analyzer-*`) + cppcheck run in CI.
- All tests run in Docker; the host has no compiler/libraries installed.
- Never merge with "ASan errors to fix later".

## Suggested layout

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

## Delivery checklist

- [ ] `-Wall -Wextra -Wpedantic` clean, Debug `-Werror`
- [ ] Debug ASan/UBSan passes
- [ ] Valgrind shows no leaks on critical paths
- [ ] clang-tidy/cppcheck pass
- [ ] Reproducible Docker build
- [ ] Headless tests run
- [ ] GPU resource release order is correct
- [ ] Shaders are offline build artifacts
- [ ] C# boundary only passes POD/handles
