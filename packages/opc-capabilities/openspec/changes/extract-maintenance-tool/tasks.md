# 实施清单：extract-maintenance-tool

> 前置：提案评审通过后再改代码。评审重点：方案 B/B′、能力包来源、契约版本、删除实现归属。

## 1. 决策与契约

- [x] 1.1 确认仓库形态：**方案 B，新建独立仓库 `opc-maintenance`**
- [ ] 1.2 定稿能力包 manifest v2 schema 与 skill 目录哈希算法
- [ ] 1.3 定稿 `installed.json` v2 兼容 schema
- [ ] 1.4 定稿 `opc-maintain` CLI 契约、输出与退出码
- [ ] 1.5 定稿能力包来源解析（`pack_dir` / `pack_index` / 显式 `--pack`）
- [x] 1.6 确认 `projects.forget` 归属：**实现与操作整体迁入维护工具**（纯确定性代码，不需要 LLM）
- [ ] 1.7 确认维护工具分发方式与 bridge / maintainer / pack 组合清单
- [x] 1.8 人工评审通过（D1/D2 已定；D3–D6 在实施前确认）

## 2. 新建 opc-maintenance

- [x] 2.1 初始化包：Node ≥ 24、ESM、strict TS、零运行时依赖、Vitest
- [x] 2.2 迁移 `install.ts` / `status.ts` / `manifest.ts`、`core/forget/` 与相关类型
- [x] 2.3 迁移 `adapters/assistants/` 与 5 个助手配置写入
- [x] 2.4 迁移 dev 保护、作用域、锁、release 切换、回滚
- [x] 2.5 实现 `uninstall` 与配置清理，保留备份
- [x] 2.6 能力包来源解析：`--pack` 目录/tarball、`pack_index`、sha256/commit、目录哈希
- [x] 2.7 实现 `forget` 执行（匹配/备份/删除），`scan` 代理到能力包
- [x] 2.8 实现固定入口、JSON/JSONL 输出、稳定退出码、`--version --json`
- [x] 2.9 迁移并补齐单元测试：安装、回滚、卸载、来源解析、forget dry-run/apply 门禁
- [x] 2.10 生成维护工具 tarball + `SHA256SUMS` + `release.json`
- [x] 2.11 跨平台验证 Linux / WSL / Windows 路径与符号链接 fallback
- [x] 2.12 维护工具自身回滚与旧版本固定副本验证

## 3. 拆分 opc-capabilities 为能力包

- [x] 3.1 移除 `src/core/install.ts`、`src/core/status.ts` 与安装相关类型
- [x] 3.2 移除 `src/adapters/assistants/`
- [x] 3.3 移除 `src/cli/opc-cap.ts` 的 install/rollback/status，保留只读兼容或删除
- [x] 3.4 保留 scan / MCP / skills；移除 forget 实现，并确认不写助手配置
- [x] 3.5 生成 manifest v2，移除 `opc-cap` 能力条目
- [x] 3.6 调整能力包构建脚本：只打包 skills / MCP / CLI / manifest
- [x] 3.7 更新 `capability_status` 读取 v2 兼容 `installed.json`
- [x] 3.8 迁移或删除 `scripts/bootstrap.sh`、`scripts/uninstall-all.sh`
- [x] 3.9 更新测试：移除安装/forget 测试，保留 scan/MCP/manifest 测试
- [x] 3.10 更新 README、AGENTS.md、TODO、docs 与能力包定位
- [x] 3.11 验证能力包 tarball 不含安装器、助手配置写入、删除实现或引导脚本

## 4. agent-bridge 接入

- [x] 4.1 配置新增 `maintainer_dir` / `pack_dir`，保留 `package_dir` 兼容（`pack_index` 待补）
- [x] 4.2 `opc-maintenance` 适配器改为调用 `opc-maintain`，保持固定入口 + argv
- [x] 4.3 启动 `--version --json` 版本握手，失败时不声明扩展
- [x] 4.4 映射维护工具错误码到 extension 稳定错误码
- [x] 4.5 保留 `allow_apply_forget`、并发、超时与审计
- [x] 4.6 更新适配器测试：状态、安装、扫描、删除、legacy 回退
- [x] 4.7 更新 README、配置示例与规格
- [x] 4.8 验证旧 `package_dir` 过渡模式，不允许新旧同时执行

## 5. opc_hub 切换

- [x] 5.1 确认 `extension` / `extension_result` 无 wire 变化
- [x] 5.2 下线旧 `capabilities/deploy`、`capabilities/rollback`、`projects/discover` 助手路径
- [x] 5.3 设备未声明扩展时返回明确错误，不再走 LLM 维护
- [x] 5.4 维护面板、审批、重试与新错误码对齐
- [x] 5.5 更新测试与 README 接口表

## 6. 迁移与兼容

- [ ] 6.1 旧 `installed.json` 原地接管测试（global / project dev）
- [ ] 6.2 旧 release 与 `current` 布局兼容验证
- [ ] 6.3 回滚演练：pack、maintainer、bridge 三层
- [x] 6.4 新目录灰度：status → install（双包）→ rollback → forget dry-run/apply；原有项目保持不变
- [ ] 6.5 发布组合清单与固定 sha256 记录

## 7. 归档

- [ ] 7.1 规格增量合并到 `openspec/specs/`
- [ ] 7.2 提案移入 `openspec/changes/archive/YYYY-MM-DD-extract-maintenance-tool/`
- [ ] 7.3 运行 `bash scripts/validate-openspec.sh` 与项目测试/构建
- [ ] 7.4 更新 `openspec/changes/README.md`
