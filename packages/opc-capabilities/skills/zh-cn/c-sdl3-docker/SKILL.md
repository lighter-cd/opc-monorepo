---
name: c-sdl3-docker
description: "C/SDL3 图形引擎的 Docker 开发与发布：基础镜像、SDL3/Vulkan/clang-tidy/Valgrind 依赖、SDL_shadercross builder stage、WSL2 的 /dev/dxg 与 WSLg、Debug/Release/静态分析/无头测试命令。"
---

# C/SDL3 图形引擎的 Docker 开发与发布

开发、测试、静态分析和发布都必须在 Docker 内完成；宿主机只提供 Docker、GPU 设备和显示 socket。

## 镜像策略

- 基础镜像优先用 `wischner/gcc-x86_64-linux-sdl:latest`：内置 SDL3、GDB、Valgrind、CMake、Ninja 和 X11/Wayland/OpenGL 基础。
- 需要更完整 Vulkan 工具链时可参考 `jakoch/cpp-devbox:bookworm-with-vulkansdk-latest`。
- 不要每次从空白 Ubuntu 重新安装 SDL3；先用 `pkg-config --modversion sdl3` 确认基础镜像版本。
- 最终镜像只带运行时/工具链，不带 SPIRV-Cross 源码与中间构建产物。
- 镜像 tag 固定版本，例如 `nare-dev:0.1.0`，不要只用 `latest` 做可复现发布。

## Dockerfile 骨架

```dockerfile
FROM wischner/gcc-x86_64-linux-sdl:latest

ENV DEBIAN_FRONTEND=noninteractive
ENV CC=gcc
ENV CXX=g++

RUN apt-get update && apt-get install -y --no-install-recommends \
    clang-18 clang-tidy-18 clang-format-18 \
    cppcheck \
    libvulkan-dev vulkan-tools glslc spirv-tools \
    libx11-dev libxext-dev libxrandr-dev libxcursor-dev \
    libxi-dev libxfixes-dev libxkbcommon-dev \
    libwayland-dev libdecor-0-dev \
    libgl1-mesa-dev libgles2-mesa-dev libegl1-mesa-dev \
    libdrm-dev libgbm-dev \
    && rm -rf /var/lib/apt/lists/*

RUN update-alternatives --install /usr/bin/clang clang /usr/bin/clang-18 100 \
    && update-alternatives --install /usr/bin/clang-tidy clang-tidy /usr/bin/clang-tidy-18 100

WORKDIR /work
CMD ["/bin/bash"]
```

`xkbcommon`、`wayland`、`decor` 缺失时，SDL3 可能报 “No available video device”。

## SDL_shadercross builder stage

`SDL_shadercross` 没有 Linux 预编译包；用独立 builder stage：

```dockerfile
FROM wischner/gcc-x86_64-linux-sdl:latest AS shadercross-builder

RUN apt-get update && apt-get install -y --no-install-recommends \
    git cmake ninja-build pkg-config python3 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /src

RUN git clone --depth 1 https://github.com/KhronosGroup/SPIRV-Cross.git \
    && cmake -S SPIRV-Cross -B SPIRV-Cross/build -G Ninja \
       -DCMAKE_BUILD_TYPE=Release \
       -DSPIRV_CROSS_SHARED=ON \
       -DSPIRV_CROSS_CLI=ON \
       -DCMAKE_INSTALL_PREFIX=/usr/local \
    && cmake --build SPIRV-Cross/build \
    && cmake --install SPIRV-Cross/build

RUN git clone --depth 1 --recursive https://github.com/libsdl-org/SDL_shadercross.git \
    && cmake -S SDL_shadercross -B SDL_shadercross/build -G Ninja \
       -DCMAKE_BUILD_TYPE=Release \
       -DCMAKE_INSTALL_PREFIX=/usr/local \
    && cmake --build SDL_shadercross/build \
    && cmake --install SDL_shadercross/build
```

最终镜像：

```dockerfile
FROM wischner/gcc-x86_64-linux-sdl:latest
COPY --from=shadercross-builder /usr/local/bin/sdshadercross /usr/local/bin/
COPY --from=shadercross-builder /usr/local/lib/libSDL3_shadercross* /usr/local/lib/
COPY --from=shadercross-builder /usr/local/include/SDL3_shadercross /usr/local/include/
RUN ldconfig
WORKDIR /work
CMD ["/bin/bash"]
```

如果 `find_package(spirv_cross_c_shared)` 失败，检查 `/usr/local/lib/cmake/spirv_cross_c_shared/` 是否存在，并显式传 `-Dspirv_cross_c_shared_DIR=...`。

## 构建镜像

```bash
docker build -t nare-dev:0.1.0 -f docker/Dockerfile .
```

只在 Dockerfile/依赖变化时重建；代码变化通过 bind mount 进入容器。

## Debug + ASan

```bash
docker run --rm -it \
  -v "$PWD":/work -w /work \
  nare-dev:0.1.0 \
  bash -lc 'cmake -S . -B build/debug -G Ninja -DCMAKE_BUILD_TYPE=Debug && \
            cmake --build build/debug -j && \
            ctest --test-dir build/debug --output-on-failure'
```

- Debug 必须带 `-fsanitize=address,undefined` 和 `-Werror`。
- 运行测试或可执行文件时，ASan 报错即失败。

## Release

```bash
docker run --rm -it \
  -v "$PWD":/work -w /work \
  nare-dev:0.1.0 \
  bash -lc 'cmake -S . -B build/release -G Ninja -DCMAKE_BUILD_TYPE=Release && \
            cmake --build build/release -j && \
            ctest --test-dir build/release --output-on-failure && \
            cmake --install build/release --prefix dist'
```

- Release 不带 sanitizer；产物写回 `dist/`。
- 发布包在容器内生成，宿主机只负责签名/上传。

## 静态分析

```bash
docker run --rm -it \
  -v "$PWD":/work -w /work \
  nare-dev:0.1.0 \
  bash -lc 'cmake -S . -B build/tidy -G Ninja \
              -DCMAKE_BUILD_TYPE=Debug \
              -DCMAKE_EXPORT_COMPILE_COMMANDS=ON && \
            cmake --build build/tidy -j && \
            cppcheck --project=build/tidy/compile_commands.json \
              --enable=warning,performance,portability \
              --error-exitcode=1 --inline-suppr'
```

- clang-tidy 可设 `CMAKE_C_CLANG_TIDY` 随编译运行，或用 `run-clang-tidy -p build/tidy`。
- `.clang-tidy` 提交到仓库，启用 `bugprone-*`、`cert-*`、`clang-analyzer-*`。

## Valgrind

```bash
docker run --rm -it \
  -v "$PWD":/work -w /work \
  nare-dev:0.1.0 \
  bash -lc 'valgrind --leak-check=full --show-leak-kinds=all \
            --track-origins=yes --error-exitcode=1 \
            ./build/debug/nare'
```

Valgrind 是 ASan 的补充，不作为日常主循环。

## WSL2 GPU 与显示

- 项目放在 WSL2 Linux 文件系统（如 `~/projects/nare`），不要放 `/mnt/c`。
- GPU 通过 `/dev/dxg` 暴露；需要 Vulkan 时加 `--device=/dev/dxg`。
- 带窗口运行需要 WSLg：

```bash
docker run --rm -it \
  -e DISPLAY=$DISPLAY -e WAYLAND_DISPLAY=$WAYLAND_DISPLAY \
  -v /tmp/.X11-unix:/tmp/.X11-unix -v /mnt/wslg:/mnt/wslg \
  --device=/dev/dxg \
  -v "$PWD":/work -w /work \
  nare-dev:0.1.0
```

- 用 `vulkaninfo --summary` / `glxinfo` 验证 GPU；显示 `llvmpipe` 说明是软件渲染。
- 不要把“窗口能开”作为开发前置条件；无头/离屏测试优先。

## 着色器

```bash
docker run --rm -it -v "$PWD":/work -w /work nare-dev:0.1.0 \
  bash -lc 'sdshadercross -DPLATFORM_VULKAN -o shaders/gbuffer.spv shaders/gbuffer.hlsl'
```

- 着色器在构建/发布阶段编译，不在游戏启动时编译。
- 产物 `.spv`/`.dxil`/`.msl` 作为资源打包。

## 禁止项

- 在宿主机直接 `apt install` SDL3/clang-tidy/Valgrind 作为项目依赖；
- `docker run` 不带 `--rm` 留下容器；
- 镜像使用浮动 `latest` 做正式发布；
- Release 构建携带 `-fsanitize`；
- 运行时编译 HLSL；
- 把 GPU 设备、显示 socket 或凭据写进仓库。
