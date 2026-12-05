# 提案：OPC 维护执行器适配器

## Why

`device-maintenance` 只定义通用扩展信封。OPC 的项目扫描、能力安装/回滚、项目记录清除需要非 LLM 执行器来消费，避免继续把这些操作交给编程助手。

执行器必须：

- 只执行固定 Node 入口和白名单方法；
- 不经过 shell，不接受自由 prompt；
- 默认关闭，本地显式启用；
- 同时受平台 scope 和本地配置约束；
- 复用 `opc-cap` / `project-scan` / `project-forget`，不重写能力层。

## What Changes

在 agent-bridge 增加可选的 `opc-maintenance` 适配器：

- 读取本地配置的 `package_dir` / `node`；
- 把 `opc` 扩展方法映射到固定 CLI；
- 解析 `OPC_DEPLOY` / `OPC_PROJECT` JSONL 为结构化结果；
- 实现超时、取消、并发、幂等、审计；
- 定义 `device:read` / `device:maintain` scope 映射；
- 默认关闭；`projects.forget apply` 还需本地额外许可。

OPC 方法、参数、结果和错误以 opc-capabilities 的
`docs/maintenance-contract.md` / `contracts/opc-maintenance-v1.json` 为准，本适配器不复制业务定义。

## Impact

- 新增适配器与配置解析；
- 新增测试 fixture，不执行真实安装/删除；
- 不改变 `run_task`、`scan`、ACP/A2A；
- 依赖 `device-maintenance` 扩展提案；
- 合并后仍需在 opc_hub 侧增加维护任务入口。
