---
name: typescript-node
description: "Node.js 24 + TypeScript 工程规范：ESM/NodeNext、strict、入口与目录、配置校验、错误与日志、测试、构建与发布。适用于 Node 后端、CLI、Worker 和 Agent 服务。"
---

# Node.js + TypeScript 工程规范

## 适用

- 有 `package.json` 且使用 TypeScript（`tsconfig.json` 或 `typescript` 依赖）；
- Node 后端（Express/Fastify/Nest/Hono/Koa）、CLI、Worker、Agent 服务；
- 不用于纯前端 Vite 项目；前端规则见 `agent-web-app`。

## 版本与模块

- Node.js `>= 24`；在 `package.json` 写 `"engines": { "node": ">=24" }`。
- 默认 ESM：`"type": "module"`。
- `tsconfig.json` 基线：

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "noImplicitOverride": true,
    "noFallthroughCasesInSwitch": true,
    "verbatimModuleSyntax": true,
    "skipLibCheck": true,
    "outDir": "dist",
    "rootDir": "src"
  },
  "include": ["src/**/*.ts"]
}
```

- 不用 `ts-node`/`tsx` 跑生产；生产运行构建后的 `dist/`。
- 相对导入带 `.js` 扩展名（NodeNext）；不要依赖打包器补全。
- 不提交 `dist/`、`node_modules/`、覆盖率与本地 `.env`。

## 目录建议

```text
src/
  index.ts          # 进程入口：读配置、启动、信号处理
  server.ts         # HTTP/WS 组装
  config.ts         # 环境变量读取与校验
  modules/          # 按业务域分层
    <domain>/
      routes.ts
      service.ts
      repository.ts
      schema.ts
  lib/              # 日志、错误、http、并发、时间
test/
  unit/
  integration/
```

- 不建“万能 `utils.ts`”；按职责拆分。
- 领域模块内部可以分层，但不要为了分层而分层；关键是边界清晰、可测试。
- 避免 barrel 文件造成循环依赖；直接导入具体模块。

## 配置与密钥

- 所有环境变量在 `config.ts` 集中读取并校验（可用 zod/valibot），启动失败要明确报错。
- 不在源码里写默认密钥；示例放 `.env.example`，真实 `.env` 只在本机。
- 浏览器可见变量只用 `VITE_` / `NEXT_PUBLIC_` / `PUBLIC_` 前缀，且绝不能放模型 key。
- 日志、错误响应、监控事件都要脱敏：`authorization`、`cookie`、`api_key`、`token`、`password`。

## 错误与日志

- 定义领域错误类型；HTTP 层统一映射状态码与 JSON 错误体。
- 不把内部堆栈返回给客户端；服务端日志保留 `request_id`。
- 使用结构化日志（pino 等），字段稳定；不要拼接不可控字符串。
- 异步任务要有超时、取消（`AbortSignal`）和重试边界；重试必须幂等。

## 进程与并发

- 入口处理 `SIGTERM`/`SIGINT`：停止接收新请求 → 等待在途请求 → 关闭连接池。
- 设置请求体大小、超时、并发上限；不要无限 `Promise.all`。
- 长任务用队列/Worker，不在 HTTP 请求里无限等待。
- 退出码：成功 0，配置/启动失败非 0。

## 测试

- 单元测试用 Vitest（或 `node:test`）；测试文件放 `test/` 或与被测文件同目录 `*.test.ts`。
- 集成测试用真实 HTTP/DB 容器或测试替身；不要只测 mock。
- `package.json` 至少有：

```json
{
  "scripts": {
    "typecheck": "tsc --noEmit",
    "test": "vitest run",
    "build": "tsc -p tsconfig.json",
    "start": "node dist/index.js"
  }
}
```

- CI 顺序：`typecheck` → `test` → `build`，三者都要过。
- 不为了覆盖率写无断言测试；关键分支、错误路径、边界值优先。

## 禁止项

- `any` 兜底、`@ts-ignore` 掩盖真实问题；
- 生产代码里 `console.log` 代替日志；
- 在请求处理里同步读大文件或执行阻塞 CPU 任务；
- 把密钥、连接串、token 写进仓库或前端 bundle；
- 用 `npm install` 的浮动版本替代锁文件；提交 lockfile。

## 交付检查

- [ ] `npm run typecheck` 通过
- [ ] `npm test` 通过
- [ ] `npm run build` 通过，`node dist/index.js` 可启动
- [ ] 配置缺失时启动失败且错误清晰
- [ ] 日志无密钥/令牌
- [ ] `.env` 未提交，`.env.example` 完整
- [ ] 进程能优雅退出
