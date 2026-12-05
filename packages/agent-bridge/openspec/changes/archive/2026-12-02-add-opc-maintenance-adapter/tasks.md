# 实施清单：add-opc-maintenance-adapter

> 前置：`add-device-maintenance-extension` 已实现；opc-capabilities 的 `opc-maintenance-v1` 契约已评审。

## 1. 配置与启动

- [x] 1.1 新增 `[maintenance]` / `[maintenance.opc]` 配置解析
- [x] 1.2 默认关闭；配置无效时不声明扩展并告警
- [x] 1.3 校验 `package_dir` 下固定入口存在
- [x] 1.4 配置测试：默认关闭、缺入口、显式启用

## 2. 执行器

- [x] 2.1 新增 `src/adapters/opc-maintenance.ts`
- [x] 2.2 方法白名单与参数校验，引用 opc-maintenance v1
- [x] 2.3 `execFile` / `spawn` 参数数组，禁止 shell
- [x] 2.4 `OPC_DEPLOY` / `OPC_PROJECT` / JSON 结果解析
- [x] 2.5 超时、取消、并发、幂等、审计
- [x] 2.6 失败映射到稳定错误码

## 3. 接入

- [x] 3.1 `src/app/session.ts` 将 `opc` 扩展分发给执行器
- [x] 3.2 扩展声明只列出实际启用方法
- [x] 3.3 scope：`device:read` / `device:maintain`
- [x] 3.4 `projects.forget apply` 额外检查 `allow_apply_forget`
- [x] 3.5 旧平台/扩展关闭时不处理

## 4. 测试

- [x] 4.1 fake Node/CLI fixture，不执行真实安装
- [x] 4.2 参数不拼 shell、非法路径、非法 ref/commit
- [x] 4.3 超时、取消、并发、重复 requestId
- [x] 4.4 install 成功/失败解析、scan/forget 结果
- [x] 4.5 权限拒绝与本地开关

## 5. 文档

- [x] 5.1 README / README.zh-CN 配置与安全说明
- [x] 5.2 部署文档链接 opc-capabilities maintenance contract
- [x] 5.3 审计字段说明

## 6. 验收

- [x] 6.1 `npm run typecheck`
- [x] 6.2 `npm run test`
- [x] 6.3 `npm run build`
- [x] 6.4 `npm run contracts:check`
- [x] 6.5 `npm run gate`

## 7. 归档

- [x] 7.1 规格合并到 `openspec/specs/opc-maintenance/spec.md`
- [x] 7.2 提案移入 `openspec/changes/archive/YYYY-MM-DD-add-opc-maintenance-adapter/`
