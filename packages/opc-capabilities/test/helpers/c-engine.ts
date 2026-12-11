import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export async function createCEngineProject(): Promise<string> {
  const project = await mkdtemp(join(tmpdir(), 'opc-c-engine-'));
  await mkdir(join(project, 'src'), { recursive: true });
  await mkdir(join(project, 'tests'), { recursive: true });
  await mkdir(join(project, 'docker'), { recursive: true });
  await mkdir(join(project, 'shaders'), { recursive: true });

  await writeFile(
    join(project, 'CMakeLists.txt'),
    `cmake_minimum_required(VERSION 3.24)
project(nare LANGUAGES C)
set(CMAKE_C_STANDARD 11)
set(CMAKE_C_STANDARD_REQUIRED ON)
set(CMAKE_EXPORT_COMPILE_COMMANDS ON)
add_compile_options(-Wall -Wextra -Wpedantic)
if(CMAKE_BUILD_TYPE STREQUAL "Debug")
  add_compile_options(-Werror -fsanitize=address,undefined -fno-omit-frame-pointer)
  add_link_options(-fsanitize=address,undefined)
endif()
find_package(SDL3 REQUIRED CONFIG)
include(CTest)
add_executable(nare src/main.c)
target_link_libraries(nare PRIVATE SDL3::SDL3)
`,
  );
  await writeFile(
    join(project, 'src', 'main.c'),
    `#include <SDL3/SDL.h>
#include <stdlib.h>

typedef struct { unsigned char *data; size_t size; } Arena;

int main(void) {
    Arena arena = {0};
    arena.data = calloc(1, 1024);
    if (!arena.data) return 1;
    arena.size = 1024;
    free(arena.data);
    return 0;
}
`,
  );
  await writeFile(join(project, 'tests', 'test_main.c'), 'int main(void) { return 0; }\n');
  await writeFile(
    join(project, 'docker', 'Dockerfile'),
    `FROM wischner/gcc-x86_64-linux-sdl:latest
RUN apt-get update && apt-get install -y --no-install-recommends \\
    clang-18 clang-tidy-18 cppcheck valgrind \\
    libvulkan-dev vulkan-tools glslc spirv-tools \\
    && rm -rf /var/lib/apt/lists/*
WORKDIR /work
CMD ["/bin/bash"]
`,
  );
  await writeFile(join(project, 'shaders', 'gbuffer.hlsl'), 'float4 main() : SV_Target { return 0; }\n');
  await writeFile(join(project, '.clang-tidy'), 'Checks: >\n  bugprone-*,\n  cert-*,\n  clang-analyzer-*\nWarningsAsErrors: "*"\n');
  await writeFile(join(project, '.clang-format'), 'BasedOnStyle: LLVM\n');
  await writeFile(join(project, '.gitignore'), 'build/\ncompile_commands.json\n');
  return project;
}

export async function createBrokenCEngineProject(): Promise<string> {
  const project = await mkdtemp(join(tmpdir(), 'opc-c-engine-broken-'));
  await mkdir(join(project, 'src'), { recursive: true });
  await writeFile(
    join(project, 'CMakeLists.txt'),
    'cmake_minimum_required(VERSION 3.24)\nproject(broken LANGUAGES C)\nset(CMAKE_C_STANDARD 11)\nfind_package(SDL3 REQUIRED CONFIG)\n',
  );
  await writeFile(join(project, 'src', 'main.c'), 'int main(void) { return 0; }\n');
  await writeFile(join(project, 'shaders.hlsl'), 'float4 main() : SV_Target { return 0; }\n');
  return project;
}
