# 设计：device-maintenance 通用扩展

## 1. 协议形态

### 能力声明

```json
{
  "type": "hello",
  "protocolVersion": 1,
  "capabilities": ["device-maintenance"],
  "extensions": [
    {
      "id": "opc",
      "version": 1,
      "methods": [
        "capabilities.status",
        "capabilities.install",
        "capabilities.rollback",
        "projects.scan",
        "projects.forget"
      ]
    }
  ]
}
```

- `extensions` 是可选字段；旧平台忽略，旧 bridge 不发送；
- `capabilities` 只声明通用信封支持；
- 具体方法由 `extensions[].methods` 协商；
- 未声明的扩展/方法不得调用。

### 请求

```json
{
  "type": "extension",
  "extension": "opc",
  "extensionVersion": 1,
  "extensionMethod": "projects.scan",
  "requestId": "req_...",
  "params": {},
  "timeoutMs": 300000,
  "requestedBy": "platform",
  "purpose": "project-discovery"
}
```

### 结果

```json
{
  "type": "extension_result",
  "extension": "opc",
  "extensionVersion": 1,
  "extensionMethod": "projects.scan",
  "requestId": "req_...",
  "ok": true,
  "result": {},
  "error": {
    "code": "invalid_params",
    "message": "roots must be absolute paths",
    "retryable": false
  }
}
```

## 2. 约束

- `extension` / `extensionVersion` / `extensionMethod` / `requestId` 必填；
- `requestId` ≤ 128 字符；
- `params` 序列化后 ≤ 64 KiB；
- `timeoutMs` 默认 300000，最大 1800000；
- `result` ≤ 1 MiB；超出返回 `too_large`；
- 同一连接内重复 `requestId` 在 TTL 内返回同一结果；
- 未知字段忽略；必填字段缺失拒帧但不崩溃；
- 扩展失败不得断开主连接。

## 3. 错误码

```text
extension_not_supported
method_not_supported
invalid_params
unauthorized
timeout
too_large
aborted
internal
```

后续具体扩展可以在 `error.detail` 中携带自己的错误码，但顶层错误码保持稳定。

## 4. 为什么不用 `run_task`

`run_task` 的语义是“启动一个 LLM 编程任务”，必填 `agentType`，并与会话、交互、步骤流、权限模式绑定。维护操作没有这些语义，复用会导致：

- 平台必须伪装成 LLM 任务；
- 维护结果混进 `task_step` / `task_message`；
- 无法独立控制并发、超时和权限；
- 无法在不影响编码任务的情况下关闭维护面。

因此使用独立可选扩展消息，而不是复用 `run_task`。

## 5. 为什么不用 A2A/ACP metadata

A2A/ACP 是面向 agent 的标准协议面，维护操作不是 agent 能力。把它们塞进 `message.metadata` 会让标准客户端误以为这是普通任务。扩展通道只在 bridge 私有的 WS 契约中提供，A2A/ACP 不暴露。

## 6. 与后续 OPC 契约的关系

agent-bridge 只定义通用信封、能力协商、错误和限制；OPC 方法名、参数、结果、白名单和权限由 opc-capabilities 的 `docs/maintenance-contract.md` 定义。bridge 的 `opc-maintenance` 适配器引用该契约，不复制业务语义。

## 7. 安全

- 扩展默认关闭，本地显式启用后才声明；
- 读类和写类方法使用不同 scope；
- 具体执行器必须使用固定可执行文件 + 参数数组，禁止 shell；
- 审计记录 requestId / extension / method / requestedBy / purpose / 结果码 / 耗时，不记录凭据；
- 未知扩展和方法只返回错误，不尝试降级执行。
