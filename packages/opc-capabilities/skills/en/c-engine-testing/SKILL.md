---
name: c-engine-testing
description: "C graphics engine testing and CI: layered CTest, headless/offscreen rendering, ASan/UBSan, Valgrind, clang-tidy/cppcheck, golden images, Docker CI and release artifact verification."
---

# C graphics engine testing and CI

## Test layers

| Layer | Content | Tools |
| --- | --- | --- |
| Unit | arena, math, scene, serialization, resource tables | CTest + assertions |
| Integration | init/shutdown, file loading, shader loading | CTest + temp dirs |
| Render | offscreen render, pixel/image comparison | SDL_GPU + golden images |
| Memory | leaks, bounds, UAF, UB | ASan/UBSan, Valgrind |
| Static | API misuse, path-sensitive issues | clang-tidy, cppcheck |

- Unit/integration tests must run without a GPU.
- Mark render tests optional/separate; skip instead of failing when CI has no GPU.
- Add a regression test for every bug fix where practical.

## CTest baseline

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

- Test binaries use their own `main` or a test framework; no interactive input.
- Failures print enough context; never just return 1.
- Write temp files under `build/test-tmp/` and clean up.

## Debug + ASan/UBSan

```bash
cmake -S . -B build/debug -G Ninja \
  -DCMAKE_BUILD_TYPE=Debug \
  -DCMAKE_C_FLAGS="-fsanitize=address,undefined -fno-omit-frame-pointer -g -O1" \
  -DCMAKE_EXE_LINKER_FLAGS="-fsanitize=address,undefined"
cmake --build build/debug -j
ctest --test-dir build/debug --output-on-failure
```

- ASan reports are failures; never "merge now, fix later".
- CI sets `ASAN_OPTIONS=detect_leaks=1:abort_on_error=1`.
- Suppressions need a reason and a scope; never disable globally.

## Valgrind

```bash
valgrind --leak-check=full --show-leak-kinds=all \
  --track-origins=yes --error-exitcode=1 \
  ./build/debug/engine_tests
```

- Run critical paths; not the daily loop.
- Cross-check with ASan; keep reports when they disagree.

## Static analysis

```bash
cmake -S . -B build/tidy -G Ninja \
  -DCMAKE_BUILD_TYPE=Debug \
  -DCMAKE_EXPORT_COMPILE_COMMANDS=ON
cmake --build build/tidy -j
cppcheck --project=build/tidy/compile_commands.json \
  --enable=warning,performance,portability \
  --error-exitcode=1 --inline-suppr
```

- Pin the check set in `.clang-tidy`.
- New warnings block by default; suppress historical ones explicitly with a reason.

## Headless rendering and golden images

- Create a GPU device, render to an offscreen texture, read back pixels.
- Fix resolution, format, color space, sampling and clear color.
- Allow tiny image differences (e.g. 1–2 per channel) and emit a diff image.
- Store baselines under `tests/golden/<case>.png`; updates need human approval.
- Mark `gpu` tests and skip when CI has no GPU; run them on a dedicated runner.

## Docker CI

```bash
# Build the image
docker build -t nare-ci:latest -f docker/Dockerfile .

# Debug + tests
docker run --rm -v "$PWD":/work -w /work nare-ci:latest \
  bash -lc 'cmake -S . -B build/debug -G Ninja -DCMAKE_BUILD_TYPE=Debug && \
            cmake --build build/debug -j && \
            ctest --test-dir build/debug --output-on-failure'

# Static analysis
docker run --rm -v "$PWD":/work -w /work nare-ci:latest \
  bash -lc 'cmake -S . -B build/tidy -G Ninja -DCMAKE_BUILD_TYPE=Debug \
              -DCMAKE_EXPORT_COMPILE_COMMANDS=ON && \
            cmake --build build/tidy -j && \
            cppcheck --project=build/tidy/compile_commands.json \
              --error-exitcode=1 --enable=warning,performance,portability'
```

- CI installs no host toolchain; every step runs in the image.
- Cache the image by Dockerfile hash; bind-mount the code.
- Keep full CTest/ASan/Valgrind logs on failure.

## Release verification

```bash
docker run --rm -v "$PWD":/work -w /work nare-ci:latest \
  bash -lc 'cmake -S . -B build/release -G Ninja -DCMAKE_BUILD_TYPE=Release && \
            cmake --build build/release -j && \
            ctest --test-dir build/release --output-on-failure && \
            cmake --install build/release --prefix dist'
```

- Release has no sanitizers; verify it does not depend on Debug options.
- Check `dist/` contains binaries, required assets, shader artifacts and licenses.
- Record the image tag, commit and tool versions.

## Delivery checklist

- [ ] CTest runs with one command
- [ ] Unit/integration tests need no GPU
- [ ] Debug ASan/UBSan passes
- [ ] Valgrind passes on critical paths
- [ ] clang-tidy/cppcheck pass
- [ ] Render tests run headless
- [ ] CI runs entirely in Docker
- [ ] Release artifacts are verified
