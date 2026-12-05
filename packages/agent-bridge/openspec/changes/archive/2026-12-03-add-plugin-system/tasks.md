# 实施清单：add-plugin-system

> 前置：提案评审通过后再改核心协议/配置。P1–P6 需要确认。

## 1. 核心插件协议

- [x] 1.1 冻结 `plugin` / `plugin_result` 为插件协议 v1
- [x] 1.2 `hello.plugins` 增加可选 `protocolVersion` / `scopes`
- [x] 1.3 核心按 `scopes[method]` 做服务身份鉴权，移除 OPC 方法名
- [x] 1.4 直接切换为 plugin/plugin_result 与 hello.plugins，不保留旧字段
- [x] 1.5 协议/规格/README 改为通用插件描述

## 2. 插件宿主

- [x] 2.1 新增 `src/plugins/`：清单解析、包解析、配置
- [x] 2.2 实现 stdio 子进程生命周期：init / ready / invoke / result / shutdown
- [x] 2.3 实现超时、并发、消息大小、崩溃退避与不可用状态
- [x] 2.4 插件未 ready 时不写入 `hello.plugins`
- [x] 2.5 审计记录 plugin id / method / requestId / 结果码 / 耗时
- [x] 2.6 假插件单元测试与崩溃/超时测试

## 3. 配置

- [x] 3.6 插件批准：`plugins approve/revoke/list`，绑定版本与入口 sha256
- [x] 3.7 启用但未批准、版本/入口变化的插件跳过并警告

- [x] 3.1 新增 `[plugins.<id>]`：enabled / package / version / protocol_version / plugin_dir / options
- [x] 3.2 `options` 原样传给插件，核心不解释
- [x] 3.3 删除 `[maintenance]`，只保留 `[plugins.*]`
- [x] 3.4 包名/版本/清单 id 校验，拒绝平台传入的包名或 URL
- [x] 3.5 配置测试与迁移测试

## 4. OPC 插件包

- [x] 4.1 新建 `packages/agent-bridge-plugin-opc`（或独立仓库）
- [x] 4.2 `agentBridge` 清单与 stdio 入口
- [x] 4.3 迁移 OPC 方法、参数校验、结果解析、scope 与本地开关
- [x] 4.4 插件调用 `opc-maintain` 固定入口，不拼 shell
- [x] 4.5 插件自有契约、README、测试
- [x] 4.6 插件打包为独立 npm tarball，固定版本

## 5. 切换与清理

- [x] 5.1 插件与内置 OPC 适配器并行验证
- [x] 5.2 默认优先 `[plugins.opc]`，旧配置自动转换
- [x] 5.3 删除 `src/adapters/opc-maintenance.ts`
- [x] 5.4 删除 `scopeForOpcMethod` 与 OPC 专属配置
- [x] 5.5 删除核心 OPC 规格/文档，迁移到插件包
- [x] 5.6 `opc_hub` 适配新描述符（如需要）
- [x] 5.7 `npm run gate` 与插件端到端测试

## 6. 归档

- [x] 6.1 规格合并到 `openspec/specs/plugin-system/spec.md`
- [x] 6.2 提案移入 `openspec/changes/archive/2026-12-03-add-plugin-system/`
- [x] 6.3 更新 `openspec/changes/README.md`
