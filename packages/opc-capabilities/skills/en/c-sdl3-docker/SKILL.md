---
name: c-sdl3-docker
description: "Dockerized development and release for C/SDL3 graphics engines: base image, SDL3/Vulkan/clang-tidy/Valgrind dependencies, SDL_shadercross builder stage, WSL2 /dev/dxg and WSLg, and Debug/Release/static-analysis/headless commands."
---

# Dockerized C/SDL3 graphics engine development

Development, tests, static analysis and release all run inside Docker. The host provides only Docker, GPU devices and display sockets.

## Image strategy

- Prefer `wischner/gcc-x86_64-linux-sdl:latest` as the base: it includes SDL3, GDB, Valgrind, CMake, Ninja and X11/Wayland/OpenGL foundations.
- For a fuller Vulkan toolchain, consider `jakoch/cpp-devbox:bookworm-with-vulkansdk-latest`.
- Do not reinstall SDL3 from a blank Ubuntu every time; check `pkg-config --modversion sdl3` first.
- The final image carries runtime/tooling only, not SPIRV-Cross sources or intermediate build files.
- Pin image tags, e.g. `nare-dev:0.1.0`; do not rely on `latest` for reproducible release.

## Dockerfile skeleton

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

Missing `xkbcommon`, `wayland` or `decor` can make SDL3 report "No available video device".

## SDL_shadercross builder stage

`SDL_shadercross` has no prebuilt Linux package; use a separate builder stage:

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

Final image:

```dockerfile
FROM wischner/gcc-x86_64-linux-sdl:latest
COPY --from=shadercross-builder /usr/local/bin/sdshadercross /usr/local/bin/
COPY --from=shadercross-builder /usr/local/lib/libSDL3_shadercross* /usr/local/lib/
COPY --from=shadercross-builder /usr/local/include/SDL3_shadercross /usr/local/include/
RUN ldconfig
WORKDIR /work
CMD ["/bin/bash"]
```

If `find_package(spirv_cross_c_shared)` fails, check `/usr/local/lib/cmake/spirv_cross_c_shared/` and pass `-Dspirv_cross_c_shared_DIR=...` explicitly.

## Build the image

```bash
docker build -t nare-dev:0.1.0 -f docker/Dockerfile .
```

Rebuild only when the Dockerfile/dependencies change; mount code via bind mount.

## Debug + ASan

```bash
docker run --rm -it \
  -v "$PWD":/work -w /work \
  nare-dev:0.1.0 \
  bash -lc 'cmake -S . -B build/debug -G Ninja -DCMAKE_BUILD_TYPE=Debug && \
            cmake --build build/debug -j && \
            ctest --test-dir build/debug --output-on-failure'
```

- Debug must carry `-fsanitize=address,undefined` and `-Werror`.
- Any ASan report during tests/execution is a failure.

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

- Release carries no sanitizers; artifacts land in `dist/`.
- Build the release package inside the container; the host only signs/uploads.

## Static analysis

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

- Set `CMAKE_C_CLANG_TIDY` to run with compilation, or use `run-clang-tidy -p build/tidy`.
- Commit `.clang-tidy` with `bugprone-*`, `cert-*`, `clang-analyzer-*`.

## Valgrind

```bash
docker run --rm -it \
  -v "$PWD":/work -w /work \
  nare-dev:0.1.0 \
  bash -lc 'valgrind --leak-check=full --show-leak-kinds=all \
            --track-origins=yes --error-exitcode=1 \
            ./build/debug/nare'
```

Valgrind supplements ASan; it is not the daily loop.

## WSL2 GPU and display

- Keep the project on the WSL2 Linux filesystem (e.g. `~/projects/nare`), not `/mnt/c`.
- GPU is exposed via `/dev/dxg`; add `--device=/dev/dxg` when Vulkan is needed.
- Windowed runs need WSLg:

```bash
docker run --rm -it \
  -e DISPLAY=$DISPLAY -e WAYLAND_DISPLAY=$WAYLAND_DISPLAY \
  -v /tmp/.X11-unix:/tmp/.X11-unix -v /mnt/wslg:/mnt/wslg \
  --device=/dev/dxg \
  -v "$PWD":/work -w /work \
  nare-dev:0.1.0
```

- Verify with `vulkaninfo --summary` / `glxinfo`; `llvmpipe` means software rendering.
- Do not make "a window opens" a development prerequisite; headless/offscreen tests come first.

## Shaders

```bash
docker run --rm -it -v "$PWD":/work -w /work nare-dev:0.1.0 \
  bash -lc 'sdshadercross -DPLATFORM_VULKAN -o shaders/gbuffer.spv shaders/gbuffer.hlsl'
```

- Compile shaders at build/release time, never at game startup.
- Package `.spv`/`.dxil`/`.msl` artifacts as assets.

## Anti-patterns

- Installing SDL3/clang-tidy/Valgrind on the host as project dependencies;
- `docker run` without `--rm`, leaving containers behind;
- floating `latest` tags for formal release;
- Release builds carrying `-fsanitize`;
- compiling HLSL at runtime;
- committing GPU devices, display sockets or credentials.
