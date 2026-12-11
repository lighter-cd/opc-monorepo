# 变更日志
- 2026-07-01 v4：约束 API 阶段启动的 Docker 目标。明确 `compose up -d` 必须只启动 **app stack**（nginx/php/mysql），`test` service 通过 `profiles: [test]` 排除；仅在 API 测试执行时启动 app stack。在第 3 步、核心规则、注意事项和 `run_tests.sh.template` 注释中添加了此约束。
- 2026-07-01 v3：引入 **backend root** 约定。`API_tests/` 和 `run_tests.sh` 现在位于存放 `docker-compose.yml` 的目录中 —— 单栈项目为仓库根目录，full-stack monorepo 为 `backend/` 目录（后端与 `frontend/`/`mobile/` 分离）。更新了第 1 步说明和项目结构示意图。
- 2026-06-28 v2：重构为 SOP 格式并分离内容
  - SKILL.md 改为 SOP 骨架（概述 → 5 步操作指令 → 核心规则 → 注意事项 → 相关技能），从 212 行精简至 134 行
  - 将完整的函数表、运行方式、Docker 自动启动、阶段后清理等细节外移至 `references/test-script-reference.md`
  - 与 lnmp-unittest、lnmp-docker 的 SOP + 参考引用 + 模板结构保持一致
- 2026-06-27 v1：从 lnmp-test v9 分离为独立的语言无关 API 测试技能。包含 helpers.sh、测试脚本模板、自动发现、Docker 自动启动、阶段后清理。
