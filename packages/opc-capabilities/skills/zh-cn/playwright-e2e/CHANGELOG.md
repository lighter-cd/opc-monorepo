# 变更日志
- 2026-07-01 v3：记录 Docker target 约束。`compose up -d` 仅启动 app stack；浏览器测试套件通过 `compose --profile browser-test run --rm browser-test` 一次性运行，且 `test` 和 `browser-test` 两种 service 均通过 profile 隔离，`up -d` 不启动其中任何一个。添加了核心规则条目。
- 2026-07-01 v2：引入 **backend root** 约定。`browser-tests/`、`docker/browser-test/` 相关文件和 `run_tests.sh` 现在位于存放 `docker-compose.yml`（定义了 `browser-test` service）的目录中 —— 单栈项目为仓库根目录，full-stack monorepo 为 `backend/` 目录（后端与 `frontend/`/`mobile/` 分离）。更新了第 1 步说明和项目结构示意图。
- 2026-06-28 v1：初次结构化
  - 创建 SKILL.md 为 SOP 格式（概述 → 5 步操作指令 → 核心规则 → 注意事项 → 相关技能）
  - 创建 `examples/playwright.config.js.template` —— 独立配置模板
  - 创建 `references/playwright-details.md` —— 离线 Chromium 缓存、定位器策略、禁止实践
  - 将完整配置示例、离线缓存细节、定位器详解等从 SKILL.md 外移至模板和参考文档
  - 与 lnmp-unittest、backend-apitest、backend-pagetest 的 SOP 格式保持一致
