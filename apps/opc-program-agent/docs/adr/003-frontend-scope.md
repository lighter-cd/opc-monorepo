# ADR-003: 前端范围收缩

| 元信息 | 值 |
| :--- | :--- |
| 编号 | ADR-003 |
| 日期 | 2026-09-23 |
| 状态 | 已接受（部分仍为愿景） |
| 替代 | - |

## 背景

一人公司心智负担有限。React / Vue 这类 SPA 工具链（构建配置、状态管理、路由、SSR）
对单人维护成本过高。问题：opc-agent 支持哪些前端形态？

## 备选方案

- 方案 A：全栈支持 SPA 生态（React/Vue/Next/Nuxt 等）。覆盖广，但 Skill 复杂度与维护成本陡增，超出一人公司承载力。
- 方案 B：收缩前端范围，仅支持 **微信小程序 / Alpine.js MPA / Flutter**，换取 Skill 简洁性与可维护性。

## 最终选择

选 **方案 B**：前端只覆盖小程序 / Alpine.js MPA / Flutter 三类。CLI 的选型树
（`src/cli.ts` 的 `suggestionsBySelection`）在"前端"维度上仍给出 `typescript-node`
（CLI/工具）等后端友好选项，真正的"重前端"只走 `wx-native-builder`。

> 注意：当前仓库内置 Skill 仅有 `wx-native-builder` 明确覆盖小程序；Alpine.js /
> Flutter 的专用 Skill 尚未落地，本条目前**部分是愿景**，新增前端 Skill 时应遵循本 ADR
> 的收缩原则，而非引入完整 SPA 工具链。

## 后果

- 正面：Skill 体积小、结构校准简单、RAG 角色清晰。
- 负面：不支持 SPA 生态；若用户强需求 SPA，需先突破本条（届时改写为"已替代"）。

## 相关 ADR

- ADR-002：先固定工作流
