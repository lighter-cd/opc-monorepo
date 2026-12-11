# NARE 开发环境与工具链参考（SDL3 · 纯 C · WSL2/Docker）

本文档整理自关于“以 SDL3 为图形原语层、纯 C 风格实现渲染管线、C# 仅作为 MMOARPG 原子语义边界”这一架构的讨论。目标是为 C 层开发提供一套可直接落地的环境配置：**需要的库、WSL2 下的 Docker 开发环境、内存与静态分析工具链**，以及由此衍生的工程纪律。


## 一、总体策略：为什么用 Docker，而不是裸 WSL2

在 WSL2 中直接 `apt install` 一切，初期最快，但会在两个地方出问题：**SDL3 的版本与构建选项不可复现**（不同 Ubuntu 版本的 `libsdl3-dev` 版本不同，GPU/Video 子系统的编译开关也不同），以及**ASan/UBSan 等工具链的污染**——你在调试构建中引入的 sanitizer 选项，如果与日常构建混在同一个环境中，容易出现“Debug 能跑、Release 也带着 `-fsanitize`”的意外。

Docker 方案把“编译器 + 库 + 工具链”固化成一个可版本化的镜像，WSL2 只负责运行容器和提供 GPU/显示通路。所有构建产物写回宿主机的 bind mount 目录，容器本身是一次性的（`--rm`）。这与你在 C 层追求的“可测试、可替换、低耦合”是同一套逻辑。

搜索结果中有两个现成镜像可以作为**基础镜像**，而不是从头写 Dockerfile：

- `wischner/gcc-x86_64-linux-sdl:latest`：基于 Ubuntu 22.04，**内置 SDL3（通过 `pkg-config sdl3` 可用）、GDB、Valgrind、CMake、Ninja**，以及完整的 X11/Wayland/OpenGL 基础。它已经覆盖了你 C 层开发最核心的“SDL3 + 调试工具”组合。
- `jakoch/cpp-devbox:bookworm-with-vulkansdk-latest`：基于 Debian，**包含 VulkanSDK、Mesa、CMake、Ninja、mold** 等，体积约 3.49 GB。如果你需要从第一天就启用 SDL_GPU 的 Vulkan 后端进行离屏测试或性能观察，这个镜像的 Vulkan 工具链更完整。

一个务实的组合是：**以 `wischner/gcc-x86_64-linux-sdl` 作为 `FROM` 基础**，只在其上追加你真正需要的东西（ASan 的运行时依赖、`clang-tidy`、`SDL_shadercross` 的构建产物），而不是从一个空白的 `ubuntu:24.04` 重新安装一切。这样镜像层数少、构建快，且 SDL3 的版本由基础镜像维护者固定。


## 二、核心库清单

### 2.1 SDL3 本身

SDL3 在 Linux 上“几乎无硬依赖”，但**为了获得完整功能（尤其是 Video 和 GPU 子系统），必须安装一组窗口系统和图形开发包**。SDL3 在 CMake 配置阶段会探测这些开发文件，缺失的窗口系统后端会被静默排除，最终导致运行时出现 “No available video device”。

在 Debian/Ubuntu 系上，一份覆盖 SDL3 完整功能的最小集合如下（综合自 SDL3 官方 Issue 中维护者给出的 WSL 依赖列表，以及多个 Dockerfile 的实践）：

```dockerfile
# 基础构建工具
build-essential  cmake  ninja-build  pkg-config  git

# 窗口系统与输入
libx11-dev  libxext-dev  libxrandr-dev  libxcursor-dev
libxi-dev  libxfixes-dev  libxss-dev  libxtst-dev
libxkbcommon-dev  libwayland-dev  libdecor-0-dev

# GPU / 图形
libgl1-mesa-dev  libgles2-mesa-dev  libegl1-mesa-dev
libdrm-dev  libgbm-dev

# 音频与设备
libasound2-dev  libpulse-dev  libdbus-1-dev  libudev-dev
libibus-1.0-dev  libthai-dev  libfribidi-dev

# 可选：Vulkan（SDL_GPU 的 Vulkan 后端 + SDL_shadercross 的 SPIR-V 路径）
libvulkan-dev  vulkan-tools  glslc  spirv-tools
```

`libsdl3-dev` 本身在 Ubuntu 25.04 / Debian 13 及以上可直接通过 apt 安装。但如果你的基础镜像基于 Ubuntu 22.04（如 `wischner` 镜像），它可能已经通过源码或打包方式提供了 SDL3；**不要重复安装 `libsdl3-dev`，而是用 `pkg-config --modversion sdl3` 确认已有版本**。如果版本低于 3.4（SDL_shadercross 的某些功能依赖较新的 API），则需要从源码构建并安装到 `/usr/local`，同时保留基础镜像的 SDL3 作为后备，通过 `CMAKE_DISABLE_FIND_PACKAGE_SDL3` 控制 CMake 的探测行为。

### 2.2 SDL_shadercross 与 SPIRV-Cross

`SDL_shadercross` 是你 HLSL → DXIL/SPIR-V/MSL 翻译链路的核心工具。它**不提供预编译的 Linux 二进制包**，需要通过 CMake `FetchContent` 或手动克隆构建。

搜索中记录了一个实际的构建失败：`SDL_shadercross` 的 CMake 在查找 `spirv_cross_c_shared` 这个 **C API 共享库目标**时失败，因为 `SPIRV-Cross` 的默认构建可能不生成它。这意味着你不能简单地 `FetchContent_MakeAvailable(spirv-cross)` 然后期望 `SDL_shadercross` 自动找到它。

一个可靠的构建顺序是：

1. 克隆 `SPIRV-Cross`，确保在 CMake 配置时启用 `SPIRV_CROSS_CLI=ON` 和 `SPIRV_CROSS_SHARED=ON`（或至少确保 `spirv_cross_c_shared` 目标被构建并安装）。
2. 安装 `SPIRV-Cross` 到 `/usr/local`，使其 `spirv_cross_c_sharedConfig.cmake` 进入 CMake 的搜索路径。
3. 再配置 `SDL_shadercross`，此时 `find_package(spirv_cross_c_shared)` 应当成功。

如果希望避免在 Docker 镜像中维护这套构建链，也可以将 `SDL_shadercross` 的**命令行工具**作为构建阶段的一次性产物：在镜像的 builder stage 中构建并安装到 `/usr/local/bin`，runtime stage 只需要 `sdshadercross` 可执行文件，不需要携带整套 SPIRV-Cross 的源码和开发文件。

### 2.3 Slang（可选，但值得保留）

Slang 的定位是 HLSL 的现代化替代/补充，其编译器可以输出 SPIR-V、DXIL、MSL 等。它**不替代 SDL_shadercross**，而是提供另一条“从单一源码编译到多后端”的路径。如果初期不启用 Slang，可以不在镜像中安装它；但 Dockerfile 中应当保留一个**可选的 builder stage**，使得未来启用 Slang 时不需要重构镜像结构。

Slang 的源码构建需要 CMake ≥ 3.22 和 C++17 编译器，并**递归克隆子模块**（`git clone --recursive`）。它的构建时间较长（涉及 LLVM/Clang 子模块），因此更适合放在独立的 builder stage 中，产物安装到 `/usr/local`，而不是在每次 `docker build` 时重新编译。


## 三、内存与静态分析工具链

### 3.1 AddressSanitizer + UndefinedBehaviorSanitizer：默认开启的 Debug 防线

在你与 AI 助手协作纯 C 代码的场景下，**ASan 不是“可选工具”，而是最低可接受标准的一部分**。AI 生成的 C 代码编译通过率很高，但动态运行时的堆泄漏和内存错误率显著高于安全语言。ASan 能在错误发生的瞬间给出**两次调用栈**：非法访问的位置，以及该内存最初被分配的位置——这正是快速定位 AI 代码中内存问题的核心信息。

在 CMake 中，推荐的配置是**仅在 Debug 构建中启用 ASan + UBSan**，Release 构建不携带 sanitizer 开销：

```cmake
if(CMAKE_BUILD_TYPE STREQUAL "Debug")
    add_compile_options(-fsanitize=address,undefined -fno-omit-frame-pointer -g -O1)
    add_link_options(-fsanitize=address,undefined)
endif()
```

同时，将 `-Wall -Wextra -Wpedantic -Werror` 加入 Debug 和 Release 的编译选项，**把警告当作错误**。AI 生成的代码经常带有“编译器能过但警告不干净”的模式（如有符号/无符号比较、未使用变量、隐式截断），`-Werror` 迫使它在编译期就被拦截。

ASan 的运行时库（`libasan`）在 GCC/Clang 工具链中默认可用，`wischner` 镜像的 GCC 已包含。如果使用 Clang，确保 `compiler-rt` 或对应版本的 `libasan` 被安装。

### 3.2 Valgrind：补充而非替代

`wischner` 镜像已经内置 Valgrind。Valgrind 的价值在于**无需重新编译**即可检测内存泄漏和未初始化值的使用，适合以下场景：

- 怀疑泄漏来自第三方闭源库，无法用 ASan 的重新编译方式覆盖时；
- 需要检查未初始化内存导致的“随机行为”时；
- 作为 CI 中的一个独立阶段，与 ASan 构建并行运行，形成交叉验证。

但 Valgrind 的速度开销远大于 ASan，**不作为日常迭代的主力**。它的典型用法是：ASan 构建通过后，用 Valgrind 对关键路径做一次补充扫描，或者在 ASan 无法复现的疑难泄漏上作为最后手段。

### 3.3 静态分析：clang-tidy + cppcheck

静态分析的目标不是“替代 ASan”，而是在**代码进入运行时之前**捕获路径敏感的逻辑错误和 API 误用。`clang-tidy` 的 `bugprone-*`、`cert-*`、`clang-analyzer-*` 检查集，恰好覆盖了 AI 生成 C 代码时的高频错误模式：空指针解引用、资源泄漏、有符号/无符号混用、`goto cleanup` 路径不完整等。

在 Docker 镜像中，`clang-tidy` 应作为**构建系统的一部分**被配置，而不是作为“事后手动运行”的工具。一个可行的方式是：

- 提交一份 `.clang-tidy` 配置文件，显式启用 `bugprone-*`, `cert-*`, `clang-analyzer-*`，并禁用噪声过大的检查。
- 在 CMake 中设置 `CMAKE_C_CLANG_TIDY` 为 `clang-tidy` 的路径，使得每次编译都会对翻译单元运行检查。
- 在 CI 的 `static-analysis` preset 中，将 `clang-tidy` 和 `cppcheck` 的告警视为**失败条件**（`-Werror` 风格的严格模式）。

`cppcheck` 作为补充，对 `goto cleanup` 路径中的资源泄漏和数组越界有较好的覆盖，且速度较快，适合在每次提交时运行。

### 3.4 工具链的层次关系

一个务实的“三道防线”模型：

| 层次 | 工具 | 触发时机 | 目标 |
|:---|:---|:---|:---|
| 编译期 | `-Wall -Wextra -Wpedantic -Werror` + `clang-tidy` | 每次编译 | 拦截类型错误、API 误用、可静态发现的路径问题 |
| 运行期（Debug） | **ASan + UBSan** | Debug 构建的每次运行 | 拦截越界、UAF、双重释放、未定义行为 |
| 运行期（补充） | **Valgrind** | 关键路径 / CI 独立阶段 | 补充 ASan 无法覆盖的泄漏和未初始化值场景 |

**对 AI 生成的 C 代码，ASan 的通过是合并的最低门槛，而不是“编译通过”**。编译通过只是一个零信息量的事件。


## 四、WSL2 下的 Docker 与 GPU/显示通路

### 4.1 文件系统

**项目目录必须位于 WSL2 的 Linux 文件系统中**（如 `~/projects/nare`），而不是 `/mnt/c/...`。跨文件系统的 I/O 性能差异在 C 项目的大量小文件编译中非常明显，且 Git 在 `/mnt/c` 下的行为可能异常。Docker 的 bind mount 从 Linux 侧目录挂载，不经过 Windows 文件系统转换。

### 4.2 GPU 访问：`/dev/dxg` 与 Vulkan

WSL2 的 GPU 并非通过传统的 `/dev/dri` 暴露，而是通过 **`/dev/dxg`** 设备，由 WSL 内核统一代理宿主机的所有 GPU。如果容器内需要运行 SDL_GPU 的 Vulkan 后端（例如无头渲染测试），需要：

- 在 `docker run` 时加上 `--device=/dev/dxg`，将 WSL 的 GPU 设备暴露给容器；
- 容器内安装 `libvulkan-dev`、`vulkan-tools` 和 Mesa 的 Vulkan 驱动（`mesa-vulkan-drivers`）；
- 通过 `vulkaninfo --summary` 验证容器内是否能枚举到 GPU 设备。

如果不需要在容器内实际提交 GPU 命令，而只是编译和运行**纯 CPU 逻辑 + 离屏/无头测试**，则可以暂时不暴露 `/dev/dxg`，把 GPU 相关的集成测试留到宿主机（Windows 原生或 WSLg）上进行。

### 4.3 显示输出：WSLg

如果需要在容器中运行**带窗口的 SDL3 程序**并看到画面，WSLg 是当前最顺畅的路径。WSLg 自动提供 Wayland/X11 显示服务，容器只需要将宿主 WSL 的 `DISPLAY` 和 `WAYLAND_DISPLAY` 环境变量传入，并挂载对应的 socket 目录：

```bash
docker run --rm -it \
  -e DISPLAY=$DISPLAY \
  -e WAYLAND_DISPLAY=$WAYLAND_DISPLAY \
  -e XDG_RUNTIME_DIR=/tmp/runtime-root \
  -v /tmp/.X11-unix:/tmp/.X11-unix \
  -v /mnt/wslg:/mnt/wslg \
  --device=/dev/dxg \
  -v "$PWD":/work -w /work \
  nare-dev:latest
```

SDL3 在 WSLg 下可以通过 Vulkan 或 OpenGL（Mesa 的 `d3d12` 驱动）创建渲染表面。进入容器后，用 `vulkaninfo --summary` 或 `glxinfo | grep "OpenGL renderer"` 确认是否枚举到物理 GPU；如果显示 `llvmpipe`，则正在使用软件渲染，性能不可接受。

**注意**：一个已知的 SDL3 + WSL2 问题是，即使依赖安装完整，`SDL_Init` 仍可能报 “No available video device”。如果遇到，首先确认 `libwayland-dev`、`libdecor-0-dev` 和 `libxkbcommon-dev` 是否在镜像中；其次检查 WSLg 是否真的在运行（在 WSL 内执行 `echo $WAYLAND_DISPLAY` 应有输出）。SDL3 的 WSL 支持仍在演进中，不要把“窗口能开”当作 C 层开发的前置条件——**离屏渲染 + 无头测试应当是 C 层的首要验证方式**，窗口显示只是集成阶段的附加项。


## 五、可直接使用的 Dockerfile 骨架

以下 Dockerfile 以 `wischner/gcc-x86_64-linux-sdl` 为基础，追加 sanitizer 工具链、静态分析工具和 SDL_shadercross 的构建产物。**这不是一个完整的生产镜像**，而是一个可迭代的起点。

```dockerfile
FROM wischner/gcc-x86_64-linux-sdl:latest

ENV DEBIAN_FRONTEND=noninteractive
ENV CC=gcc
ENV CXX=g++

# 追加：sanitizer 运行时、静态分析、Vulkan 工具（基础镜像可能已有部分）
RUN apt-get update && apt-get install -y --no-install-recommends \
    clang-18 clang-tidy-18 clang-format-18 \
    cppcheck \
    libvulkan-dev vulkan-tools glslc spirv-tools \
    && rm -rf /var/lib/apt/lists/*

# 可选：将 clang-18 设为默认 clang（如果基础镜像的 gcc 版本较旧）
RUN update-alternatives --install /usr/bin/clang clang /usr/bin/clang-18 100 \
    && update-alternatives --install /usr/bin/clang-tidy clang-tidy /usr/bin/clang-tidy-18 100

# ---------- SDL_shadercross builder stage ----------
FROM wischner/gcc-x86_64-linux-sdl:latest AS shadercross-builder

RUN apt-get update && apt-get install -y --no-install-recommends \
    git cmake ninja-build pkg-config python3 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /src

# 先构建并安装 SPIRV-Cross，确保 spirv_cross_c_shared 可用
RUN git clone --depth 1 https://github.com/KhronosGroup/SPIRV-Cross.git \
    && cmake -S SPIRV-Cross -B SPIRV-Cross/build -G Ninja \
       -DCMAKE_BUILD_TYPE=Release \
       -DSPIRV_CROSS_SHARED=ON \
       -DSPIRV_CROSS_CLI=ON \
       -DCMAKE_INSTALL_PREFIX=/usr/local \
    && cmake --build SPIRV-Cross/build \
    && cmake --install SPIRV-Cross/build

# 再构建 SDL_shadercross
RUN git clone --depth 1 --recursive https://github.com/libsdl-org/SDL_shadercross.git \
    && cmake -S SDL_shadercross -B SDL_shadercross/build -G Ninja \
       -DCMAKE_BUILD_TYPE=Release \
       -DCMAKE_INSTALL_PREFIX=/usr/local \
    && cmake --build SDL_shadercross/build \
    && cmake --install SDL_shadercross/build

# ---------- 最终镜像 ----------
FROM wischner/gcc-x86_64-linux-sdl:latest

# 从 builder stage 复制 SDL_shadercross 的二进制和库
COPY --from=shadercross-builder /usr/local/bin/sdshadercross /usr/local/bin/
COPY --from=shadercross-builder /usr/local/lib/libSDL3_shadercross* /usr/local/lib/
COPY --from=shadercross-builder /usr/local/include/SDL3_shadercross /usr/local/include/

RUN ldconfig

# 为 bind mount 创建一个非 root 用户的匹配目录
WORKDIR /work
CMD ["/bin/bash"]
```

这个骨架有几个值得说明的选择：

- **基础镜像已经包含 SDL3、GDB、Valgrind、CMake、Ninja**，因此最终镜像中不再重复安装这些，减少层数和体积。
- **SDL_shadercross 在独立的 builder stage 中构建**，最终镜像只携带二进制、共享库和头文件。这样 SPIRV-Cross 的源码和中间构建产物不会进入运行时镜像。
- **`spirv_cross_c_shared` 的构建被显式启用**（`-DSPIRV_CROSS_SHARED=ON`），这正是搜索中记录的构建失败点。如果 SDL_shadercross 的 CMake 仍然找不到它，需要在 `SDL_shadercross` 的 configure 中通过 `-Dspirv_cross_c_shared_DIR=/usr/local/lib/cmake/spirv_cross_c_shared` 显式指定。
- **`clang-18` 和 `clang-tidy-18`** 的选择是示例性的；如果基础镜像的 GCC 版本已经足够新，可以只安装 `clang-tidy`，而不替换默认编译器。`clang-tidy` 的版本应当与 C 代码使用的 Clang/GCC 版本大致匹配，以避免 AST 解析差异。

**不包含 Slang 的构建**，因为它的构建时间较长且初期不一定启用。如果未来启用，可以新增一个独立的 `slang-builder` stage，将 `slangc` 安装到 `/usr/local/bin`，最终镜像通过 `COPY --from` 携带即可。


## 六、CMake 中的 Debug/Release 与工具链配置

一份与上述 Dockerfile 配套的最小 `CMakeLists.txt` 骨架：

```cmake
cmake_minimum_required(VERSION 3.24)
project(nare C)

set(CMAKE_C_STANDARD 11)
set(CMAKE_C_STANDARD_REQUIRED ON)
set(CMAKE_EXPORT_COMPILE_COMMANDS ON)  # 供 clang-tidy / IDE 使用

# 基础警告：所有构建类型都启用，Debug 下视为错误
add_compile_options(-Wall -Wextra -Wpedantic)

if(CMAKE_BUILD_TYPE STREQUAL "Debug")
    add_compile_options(
        -Werror
        -g -O1 -fno-omit-frame-pointer
        -fsanitize=address,undefined
    )
    add_link_options(-fsanitize=address,undefined)
endif()

# 可选：在 CI 的 static-analysis preset 中启用 clang-tidy
option(NARE_ENABLE_CLANG_TIDY "Run clang-tidy during build" OFF)
if(NARE_ENABLE_CLANG_TIDY)
    find_program(CLANG_TIDY_EXE NAMES clang-tidy clang-tidy-18)
    if(CLANG_TIDY_EXE)
        set(CMAKE_C_CLANG_TIDY "${CLANG_TIDY_EXE}")
    endif()
endif()

find_package(SDL3 REQUIRED CONFIG)

add_executable(nare src/main.c)
target_link_libraries(nare PRIVATE SDL3::SDL3)

# SDL_shadercross（如果使用其 C API）
find_package(SDL3_shadercross REQUIRED CONFIG)
target_link_libraries(nare PRIVATE SDL3_shadercross::SDL3_shadercross)
```

配套的 `.clang-tidy` 最小配置：

```yaml
Checks: >
  bugprone-*,
  cert-*,
  clang-analyzer-*,
  -bugprone-easily-swappable-parameters,
  -cert-err33-c
WarningsAsErrors: '*'
```

`cert-err33-c`（检查返回值是否被忽略）在初期噪声较大，因为 AI 生成的代码经常忽略 `malloc` 之外的返回值；可以先关闭，等代码骨架稳定后再逐步开启。


## 七、日常开发工作流摘要

以下命令假设项目目录为 `~/projects/nare`，镜像 tag 为 `nare-dev:latest`。

**构建镜像（仅在 Dockerfile 变更时）：**

```bash
cd ~/projects/nare
docker build -t nare-dev:latest -f docker/Dockerfile .
```

**Debug 构建 + ASan 运行（核心验证循环）：**

```bash
docker run --rm -it \
  -v "$PWD":/work -w /work \
  nare-dev:latest \
  bash -lc 'cmake -S . -B build/debug -G Ninja -DCMAKE_BUILD_TYPE=Debug && \
            cmake --build build/debug -j && \
            ./build/debug/nare'
```

**Release 构建（无 sanitizer，用于性能基准）：**

```bash
docker run --rm -it \
  -v "$PWD":/work -w /work \
  nare-dev:latest \
  bash -lc 'cmake -S . -B build/release -G Ninja -DCMAKE_BUILD_TYPE=Release && \
            cmake --build build/release -j'
```

**静态分析：**

```bash
docker run --rm -it \
  -v "$PWD":/work -w /work \
  nare-dev:latest \
  bash -lc 'cmake -S . -B build/tidy -G Ninja \
              -DCMAKE_BUILD_TYPE=Debug \
              -DNARE_ENABLE_CLANG_TIDY=ON && \
            cmake --build build/tidy -j'
```

**Valgrind（对已构建的 Debug 二进制）：**

```bash
docker run --rm -it \
  -v "$PWD":/work -w /work \
  nare-dev:latest \
  bash -lc 'valgrind --leak-check=full --show-leak-kinds=all \
            --track-origins=yes \
            ./build/debug/nare'
```

**带 WSLg 窗口的集成测试（仅在需要肉眼确认时使用）：**

```bash
docker run --rm -it \
  -e DISPLAY=$DISPLAY -e WAYLAND_DISPLAY=$WAYLAND_DISPLAY \
  -v /tmp/.X11-unix:/tmp/.X11-unix -v /mnt/wslg:/mnt/wslg \
  --device=/dev/dxg \
  -v "$PWD":/work -w /work \
  nare-dev:latest
```

**着色器编译（离线，在构建阶段完成，而不是运行时）：**

```bash
docker run --rm -it \
  -v "$PWD":/work -w /work \
  nare-dev:latest \
  bash -lc 'sdshadercross -DPLATFORM_VULKAN -o shaders/gbuffer.spv shaders/gbuffer.hlsl && \
            sdshadercross -DPLATFORM_METAL -o shaders/gbuffer.msl shaders/gbuffer.hlsl'
```


## 八、需要提前接受的约束

**第一，ASan 不是“可以关掉的选项”。** 在 CI 中，Debug + ASan 的构建失败必须视为合并阻断。如果你允许“ASan 报错但先合并”，AI 生成代码中的内存问题会迅速累积，最终在 C# 侧表现为无法追溯的崩溃。

**第二，Docker 镜像不保证 SDL3 的 GPU 后端可用。** 镜像能保证的是“编译通过”和“CPU 逻辑可运行”。Vulkan/Metal 后端的实际提交需要 `/dev/dxg` 和 WSLg 的正确配置，而这两者在不同 WSL 版本和 GPU 驱动下行为有差异。**不要把“容器里能创建 SDL_GPU 设备”作为 C 层开发的前置条件**，渲染管线的正确性验证应当优先在离屏/无头模式下进行。

**第三，`SDL_shadercross` 的构建是镜像中唯一的“脆弱环节”。** 它依赖 SPIRV-Cross 的特定 CMake 目标，而上游的构建行为可能变化。如果 `docker build` 在 SDL_shadercross 阶段失败，优先检查 `spirv_cross_c_sharedConfig.cmake` 是否存在于 `/usr/local/lib/cmake/` 下，以及 `SDL_shadercross` 的 `find_package` 是否指向了正确的路径。这个环节的修复成本不高，但它需要被记录为一个已知的维护点。

**第四，HLSL 着色器的编译应当发生在构建阶段，而不是 Docker 容器的运行时。** `sdshadercross` 的命令行工具在镜像构建完成后是稳定的；在每次运行容器时重新编译着色器，会把翻译工具的延迟和潜在的不确定性带入游戏启动路径。离线编译产出的 `.spv` / `.dxil` / `.msl` 应当作为资源打包进最终产品，容器只负责消费它们。

## 九、OPC 能力落地

本项目把上述 C/SDL3 图形引擎开发约定注册为 `c-graphics-engine` profile：

- Skills：
  - OPC 原创：`c-sdl3-engine`、`c-sdl3-docker`、`c-sdl3-gpu`、`c-shader-pipeline`、`c-engine-testing`；
  - 导入（MIT）：`cmake`、`static-analysis`、`sanitizers`、`valgrind`、`custom-allocators`、`memory-safe-c-cpp`、`gdb`。
- 只读诊断：`opc-c-engine-doctor` / MCP `c_engine_doctor`，检查 CMake C 标准、SDL3、ASan/UBSan、Docker 工具链、clang-tidy/cppcheck/Valgrind、CTest、shaders、arena/所有权。
- Docker 构建：`opc-c-engine-build`，支持 `image` / `build` / `test` / `analyze` / `release` / `shaders`；默认 dry-run，`--confirm` 才执行。
- 约束：开发、测试、静态分析、发布全部在 Docker 内；宿主机不安装 C/SDL3 工具链；着色器离线编译。

安装：

```bash
opc-maintain install \
  --pack <pack> --ref dev \
  --scope project --project /path/to/engine \
  --profile c-graphics-engine --locale zh-cn --targets auto
```
