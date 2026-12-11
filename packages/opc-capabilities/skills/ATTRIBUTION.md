# Skill attribution

The skills under `skills/zh-cn/` and `skills/en/` were imported from:

- Repository: `git@gitee.com:witink_frontier/awesome_coding_skills.git`
- Source revision: `a814f86`
- Original copyright: Copyright (C) 2024-2026 lighter_cd@witink_frontier

The copyright holder has authorized relicensing of the imported skill content
under the MIT License for this repository. Files retain their original
`CHANGELOG.md` and references where applicable; the `lnmp-docker` SPDX header
has been updated to `MIT` to match this repository.

## PixiJS skills

The skill under `skills/pixijs/` was imported from:

- Repository: https://github.com/pixijs/pixijs-skills
- Upstream skill: `skills/pixijs`
- Source revision: `d87a2c50b5ab022e60365827854923bd9d1de48f`
- License: MIT
- Copyright: PixiJS

`skills/zh-cn/pixijs-game/`, `skills/en/pixijs-game/`,
`skills/zh-cn/pixijs-minigame-adapter/` and
`skills/en/pixijs-minigame-adapter/` are OPC-authored additions.

The official PixiJS skill is currently English-only; the Chinese profile keeps
the official PixiJS references and adds the OPC Chinese game/adapter skills.

## Unity skills

The skills under `skills/unity/unity-*` were imported from:

- Repository: https://github.com/gamedev-skills/awesome-gamedev-agent-skills
- Upstream path: `skills/unity/`
- License: Apache-2.0
- Copyright: Copyright 2026 Abhishek Barali and the awesome-gamedev-agent-skills contributors
- License/NOTICE copies: `skills/unity/LICENSE-APACHE-2.0`, `skills/unity/NOTICE`

`skills/zh-cn/unity3d/` and `skills/en/unity3d/` are OPC-authored overview skills.
The imported Unity skills are English-only; Chinese installs keep the English
reference skills plus the OPC Chinese `unity3d` overview.

## MCP builder skill

The skill under `skills/mcp-builder/` was imported from:

- Repository: https://github.com/anthropics/skills
- Upstream path: `skills/mcp-builder/`
- License: Apache-2.0 (see `skills/mcp-builder/LICENSE.txt`)
- Copyright: Anthropic PBC and contributors

The imported MCP builder skill is English-only. Chinese installs keep the
English reference skill; `skills/zh-cn/agent-web-app/` and
`skills/zh-cn/claude-agent-sdk/` provide the OPC Chinese guidance for wiring
MCP into the Node/TypeScript agent application.

## OPC-authored agent skills

`skills/{zh-cn,en}/typescript-node/`, `agent-web-app/`, `claude-agent-sdk/`,
`agent-security/`, `llm-gateway/` and `rag-pipeline/` are OPC-authored skills.
They are informational guidance, not copied source code.

## C / SDL3 low-level skills

The skills under `skills/c/` were imported from:

- Repository: https://github.com/mohitmishra786/low-level-dev-skills
- Upstream paths:
  - `skills/build-systems/cmake`
  - `skills/build-systems/static-analysis`
  - `skills/runtimes/sanitizers`
  - `skills/profilers/valgrind`
  - `skills/allocators/custom-allocators`
  - `skills/security/memory-safe-c-cpp`
  - `skills/debuggers/gdb`
- License: MIT
- Copyright: Copyright (c) 2026 chessMan
- License copy: `skills/c/LICENSE-MIT`

The imported C skills are English-only. Chinese installs keep the English
references and add the OPC Chinese `c-sdl3-engine`, `c-sdl3-docker`,
`c-sdl3-gpu`, `c-shader-pipeline` and `c-engine-testing` skills.

Evaluated but not imported:

- `ibitato/std-c99-proj-skill` (MIT): aligned C99/arena/Valgrind workflow, but
  its scripts build with Podman. OPC requires Docker, so the workflow was
  re-authored as `c-sdl3-docker` / `c-engine-testing` instead of importing a
  conflicting container runtime.
- `Nebulavenus/forge-gpu` (zlib): excellent SDL3 GPU lessons and Claude skills,
  but the skills are tightly coupled to forge-gpu's `forge_*` headers and lesson
  code. OPC keeps it as an external reference and authors generic
  `c-sdl3-gpu` / `c-shader-pipeline` guidance instead.
