---
name: c-engine-testing
description: "C 图形引擎测试与 CI：CTest 分层、无头/离屏渲染、ASan/UBSan、Valgrind、clang-tidy/cppcheck、黄金图像、Docker 内 CI、Release 产物验证。"
---

# C 图形引擎测试与 CI

## 测试分层

| 层 | 内容 | 工具 |
| --- | --- | --- |
| 单元 | arena、数学、场景、序列化、资源表 | CTest + 断言库 |
| 集成 | 初始化/关闭、文件加载、着色器加载 | CTest + 临时目录 |
| 渲染 | 离屏渲染、像素/图像对比 | SDL_GPU + 黄金图像 |
| 内存 | 泄漏、越界、UAF、未定义行为 | ASan/UBSan、Valgrind |
| 静态 | API 误用、路径敏感问题 | clang-tidy、cppcheck |

- 单元/集成测试必须在无 GPU 环境可跑。
- 渲染测试标记为可选/独立 job；CI 无 GPU 时跳过而不是失败。
- 每个 bug 修复尽量补一个回归测试。

## CTest 基线

```cmake
include(CTest)
if(BUILD_TESTING)
  add_executable(engine_tests tests/test_main.c)
  target_link_libraries(engine_tests PRIVATE engine)
  add_test(NAME engine_tests COMMAND engine_tests)
endif()
```

```bash
ctest --test-dir build/debug --output-on-failure
```

- 测试二进制用独立 `main` 或测试框架；不要依赖交互输入。
- 测试失败输出足够上下文；不要只返回 1。
- 临时文件写到 `build/test-tmp/`，测试结束清理。

## Debug + ASan/UBSan

```bash
cmake -S . -B build/debug -G Ninja \
  -DCMAKE_BUILD_TYPE=Debug \
  -DCMAKE_C_FLAGS="-fsanitize=address,undefined -fno-omit-frame-pointer -g -O1" \
  -DCMAKE_EXE_LINKER_FLAGS="-fsanitize=address,undefined"
cmake --build build/debug -j
ctest --test-dir build/debug --output-on-failure
```

- ASan 报错 = 失败，不允许“先合并”。
- CI 设置 `ASAN_OPTIONS=detect_leaks=1:abort_on_error=1`。
- 需要抑制时写明原因和范围，不全局关闭。

## Valgrind

```bash
valgrind --leak-check=full --show-leak-kinds=all \
  --track-origins=yes --error-exitcode=1 \
  ./build/debug/engine_tests
```

- 对关键路径运行；不作为日常主循环。
- 与 ASan 结果交叉验证；两者不一致时保留报告。

## 静态分析

```bash
cmake -S . -B build/tidy -G Ninja \
  -DCMAKE_BUILD_TYPE=Debug \
  -DCMAKE_EXPORT_COMPILE_COMMANDS=ON
cmake --build build/tidy -j
cppcheck --project=build/tidy/compile_commands.json \
  --enable=warning,performance,portability \
  --error-exitcode=1 --inline-suppr
```

- clang-tidy 用 `.clang-tidy` 固定检查集。
- 新告警默认阻断；历史告警用明确抑制并记录原因。

## 无头渲染与黄金图像

- 创建 GPU device，渲染到 offscreen texture，读回像素。
- 固定分辨率、格式、颜色空间、采样和清屏色。
- 图像比较允许极小误差（如每通道 1–2），并输出 diff 图。
- 基准图放 `tests/golden/<case>.png`，更新需人工确认。
- CI 无 GPU 时标记 `gpu` 测试并跳过；本地/专用 runner 运行。

## Docker CI

```bash
# 构建镜像
docker build -t nare-ci:latest -f docker/Dockerfile .

# Debug + 测试
docker run --rm -v "$PWD":/work -w /work nare-ci:latest \
  bash -lc 'cmake -S . -B build/debug -G Ninja -DCMAKE_BUILD_TYPE=Debug && \
            cmake --build build/debug -j && \
            ctest --test-dir build/debug --output-on-failure'

# 静态分析
docker run --rm -v "$PWD":/work -w /work nare-ci:latest \
  bash -lc 'cmake -S . -B build/tidy -G Ninja -DCMAKE_BUILD_TYPE=Debug \
              -DCMAKE_EXPORT_COMPILE_COMMANDS=ON && \
            cmake --build build/tidy -j && \
            cppcheck --project=build/tidy/compile_commands.json \
              --error-exitcode=1 --enable=warning,performance,portability'
```

- CI 不安装宿主机工具链；所有步骤在镜像内。
- 镜像按 Dockerfile 哈希缓存；代码用 bind mount。
- 失败日志保留完整 CTest/ASan/Valgrind 输出。

## Release 验证

```bash
docker run --rm -v "$PWD":/work -w /work nare-ci:latest \
  bash -lc 'cmake -S . -B build/release -G Ninja -DCMAKE_BUILD_TYPE=Release && \
            cmake --build build/release -j && \
            ctest --test-dir build/release --output-on-failure && \
            cmake --install build/release --prefix dist'
```

- Release 不带 sanitizer；验证不依赖 Debug 选项。
- 检查 `dist/` 包含二进制、必要资源、着色器产物、许可证。
- 记录构建镜像 tag、commit、工具版本。

## 交付检查

- [ ] CTest 可一键运行
- [ ] 单元/集成测试不依赖 GPU
- [ ] Debug ASan/UBSan 通过
- [ ] Valgrind 关键路径通过
- [ ] clang-tidy/cppcheck 通过
- [ ] 渲染测试可无头运行
- [ ] CI 全在 Docker 内
- [ ] Release 产物经过验证
