# 设计：OPC 维护执行器适配器

## 1. 配置

```toml
[maintenance]
enabled = false
max_concurrent = 1
timeout_ms = 300000
allow_apply_forget = false

[maintenance.opc]
package_dir = "~/.opc/current"
node = "/usr/bin/node"
```

- `enabled = false` 默认不声明扩展；
- `package_dir` 必须包含 `dist/cli/opc-cap.js`、`dist/cli/project-scan.js`、`dist/cli/project-forget.js`；
- `node` 显式配置，不依赖 PATH；
- 未配置或校验失败时，不声明 `opc` 扩展，但 bridge 正常启动。

## 2. 命令映射

| 方法 | 固定入口 | 参数 |
| --- | --- | --- |
| `capabilities.status` | `dist/cli/opc-cap.js status` | `--json`, `--scope`, `--project` |
| `capabilities.install` | `dist/cli/opc-cap.js install` | `--ref`, `--commit`, `--scope`, `--project`, `--targets`, `--force`, `--jsonl` |
| `capabilities.rollback` | `dist/cli/opc-cap.js rollback` | `--to`, `--scope`, `--project`, `--jsonl` |
| `projects.scan` | `dist/cli/project-scan.js` | `--format json`, `--roots`, `--max-projects`, `--timeout-ms` |
| `projects.forget` | `dist/cli/project-forget.js` | `--path`（重复）, `--source`, `--apply`, `--backup-dir`, `--json` |

执行器使用 `spawn` / `execFile` 参数数组；禁止 `shell: true`，禁止把 params 序列化成命令行。

## 3. 参数校验

- 按 `contracts/opc-maintenance-v1.json` 校验；
- 路径必须是绝对路径，拒绝 NUL；
- `ref` 不允许 `latest` / 分支；
- `commit` 必须是 40 位小写十六进制；
- `scope` 只允许 `auto|global|project`；
- `targets` 只允许已知 ID、`auto|all|none` 或逗号组合；
- `projects.forget` 的 `apply` 默认 false，`true` 需 `allow_apply_forget`；
- 参数大小 ≤64 KiB。

## 4. 结果解析

- `capabilities.install` / `rollback`：解析 `OPC_DEPLOY` JSONL，只有 `phase=done, ok=true` 为成功；
- `projects.scan`：使用 `--format json` 的 `ScanReport`；
- `projects.forget`：使用 `--json` 的 `ForgetReport`；
- `stderr` 只作为诊断，截断后放入 `details.stderr`；
- 不把 stdout 原样返回给平台。

## 5. 权限

| 方法 | Scope | 本地条件 |
| --- | --- | --- |
| `capabilities.status` | `device:read` | `enabled` |
| `projects.scan` | `device:read` | `enabled` |
| `projects.forget` dry-run | `device:read` | `enabled` |
| `capabilities.install` | `device:maintain` | `enabled` |
| `capabilities.rollback` | `device:maintain` | `enabled` |
| `projects.forget` apply | `device:maintain` | `enabled && allow_apply_forget` |

平台授权不能绕过本地开关。

## 6. 并发、超时、幂等

- 维护任务独立并发池，默认 1；
- 不占用 LLM 任务的并发额度；
- 超时默认 300000ms，最大 1800000ms；
- 取消走 SIGTERM → 2s → SIGKILL；
- 同一 `requestId` 在 TTL（建议 10 分钟）内复用结果或 in-flight promise；
- 进程退出后清理临时状态。

## 7. 审计

记录：

```text
requestId / extension / extensionMethod / requestedBy / purpose
resultCode / durationMs / exitCode / taskKind
```

不记录：

- token / 私钥 / 环境变量；
- 完整 prompt（维护方法没有 prompt）；
- 未脱敏的家目录路径（按现有日志脱敏规则）。

## 8. 失败处理

| 情况 | 结果 |
| --- | --- |
| 未启用 | 不声明扩展；收到请求返回 `extension_not_supported` |
| package_dir 无效 | 不声明扩展，启动日志警告 |
| 方法未启用 | `method_not_supported` |
| 参数非法 | `invalid_params` |
| scope 不足 | `unauthorized` / `permission_denied` |
| 超时 | `timeout` |
| 进程异常 | `internal`，保留 stderr 摘要 |
