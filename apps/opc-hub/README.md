# OPC Hub

Agent Bridge 的**平台侧**实现：接收设备绑定、维持出站 WebSocket、下发任务，并用浏览器查看所有已联入 bridge 的工作状况。

- 技术栈：Node.js ≥ 24 + TypeScript（`node:http` + `ws` + 内置 `node:sqlite`）
- 前端：TypeScript + 原生 DOM，无打包器
- 协议：Agent Bridge wire protocol 1.0
- 默认地址：`http://127.0.0.1:8788`

> 协议权威来源：`../../packages/agent-bridge/site/src/content/docs/zh-cn/protocol/` 与 `.../api/`。
> 本项目的逐条覆盖情况见 [`docs/protocol-coverage.md`](docs/protocol-coverage.md)，实施计划见 [`docs/implementation-plan.md`](docs/implementation-plan.md)。
> ACP 交互响应计划见 [`docs/interaction-response-plan.md`](docs/interaction-response-plan.md)。

## 功能

- **设备绑定**：PKCE S256 回环授权、Device Code 兜底；token 只存 SHA-256
- **WebSocket 通道**：Bearer 鉴权、hello 校验、15s 心跳感知、45s/120s 离线判定、单设备连接替换
- **实时看板**：在线/心跳状态、容量水位与走势、Agent 清单、连接历史、任务列表
- **任务视图**：状态/phase、步骤流、stdout/stderr 实时日志、最终回答、diff、权限/表单交互
- **项目视图**：设备连接后自动扫描项目与能力状态；项目详情可检测项目类型、推荐/安装能力 profile（opc-capabilities）
- **操作**：下发任务、取消任务、响应权限/表单交互、重新扫描、Ping、`get_task` 补取历史
- **可靠性**：终态粘滞、`eventSeq` 去重、重连自动补洞、平台看门狗标记失联
- **可观测**：SSE 实时推送、`/metrics` Prometheus 文本、结构化日志（不记录令牌）

## 快速开始

```bash
cd /home/lighter/projects/opc-monorepo
npm install
npm run build -w opc-hub
npm start -w opc-hub
# 打开 http://127.0.0.1:8788
```

另一台机器（或本机另一个终端）执行：

```bash
agent-bridge connect http://127.0.0.1:8788
```

浏览器会打开授权页，确认后设备出现在看板左侧。SSH / 无浏览器场景使用：

```bash
agent-bridge connect http://127.0.0.1:8788 --no-browser
# 终端会打印验证码；打开 http://<平台地址>/bridge/device 输入
```

远程设备接入：

```bash
HOST=0.0.0.0 \
PUBLIC_URL=http://<平台公网或内网 IP>:8788 \
ADMIN_TOKEN=<随机长令牌> \
npm start
```

生产部署请把 `/bridge/authorize` 与 `/bridge/device` 也放在反向代理的登录保护之后。

## 登录与 ADMIN_TOKEN

**默认不需要登录。** 只有服务端启动时设置了 `ADMIN_TOKEN`，看板才会要求令牌。

```bash
# 1. 复制配置
cp .env.example .env

# 2. 生成一个随机令牌并写入 .env
TOKEN=$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
printf '\nADMIN_TOKEN=%s\n' "$TOKEN" >> .env

# 3. 重新构建并重启
npm run build
npm start
```

然后刷新 `http://127.0.0.1:8788`，页面顶部会出现“需要管理令牌”，把 `$TOKEN` 填进去点“登录”即可。
令牌保存在浏览器 `localStorage`，之后的 REST 与 SSE 请求都会自动带上。

如果**不想登录**，保持 `ADMIN_TOKEN` 为空（或从 `.env` / 环境变量里删掉）并重启服务即可。
默认只监听 `127.0.0.1`，本机使用可以不开登录；只有把 `HOST` 改成 `0.0.0.0` 对外暴露时才强烈建议设置。

> 注意：绑定端点 `/bridge/*` 和 `/api/bridge/*` 不受管理令牌保护 —— bridge 无法携带它。
> 对外部署时请用反向代理给这两个路径加登录保护。

## 排障：终端停在“已打开浏览器，若无反应请手动访问”

这是**正常的等待状态**，不是卡死：bridge 起了一个只监听回环的临时回调服务，正等待浏览器完成授权回调（默认 180 秒超时）。

1. 复制终端里打印的**完整** URL（包含所有 `&` 参数），粘贴到浏览器；
2. 页面会显示“允许这台设备接入平台？”，点击 **确认绑定**；
3. 浏览器显示“设备绑定成功”后，终端才会继续，依次打印：
   - `✅ 设备绑定成功（bd_…）`
   - `[agent-bridge] 已连接平台`
   - `[agent-bridge] 已上报 12 个工具状态`
4. 看板左侧随即出现设备。

常见原因：

- **只打开了页面但没有点“确认绑定”**：bridge 会一直等；
- **URL 被终端截断**：只复制了第一个 `&` 之前的部分；请完整复制；
- **WSL / 无桌面环境**：`xdg-open` 可能打不开浏览器，但不会报错，只会打印“已打开浏览器”；手动复制 URL 到 Windows 浏览器即可；
- **超过 180 秒**：bridge 会超时退出授权，重新执行 `connect` 并重新确认；
- 平台服务没起或端口不对：页面会打不开；先确认 `http://127.0.0.1:8788/api/health` 正常。

## 配置

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | HTTP 监听地址 |
| `PORT` | `8788` | HTTP 端口 |
| `PUBLIC_URL` | `http://<host>:<port>` | 对外可达地址，用于 device-code 的 `verification_uri` |
| `DATA_DIR` | `./data` | SQLite 与运行数据目录 |
| `ADMIN_TOKEN` | 空 | 设置后看板与 `/api/*` 需要令牌（Bearer / `?token=` / Cookie） |
| `OFFLINE_AFTER_MS` | `45000` | 超过该时长无帧标记心跳异常 |
| `OFFLINE_KILL_MS` | `120000` | 超过该时长强制断开 |
| `TASK_SILENT_LOST_MS` | `600000` | 任务静默且设备离线时标记失联 |
| `MAX_EVENTS_PER_TASK` | `20000` | 每任务保留事件数 |
| `AUTO_SCAN_ON_CONNECT` | `true` | 设备 hello 后自动请求 `capabilities.status` / `projects.scan` |
| `LOG_LEVEL` | `info` | `debug` / `info` / `warn` / `error` |
| `CAPABILITY_REPO_URL` | 空 | 设备能力层私有 Git 仓库 |
| `CAPABILITY_REF` | `main` | 默认 Git ref/tag |
| `CAPABILITY_COMMIT` | 空 | 默认固定 commit（推荐） |

`.env` 会在启动时自动读取，示例见 [`.env.example`](.env.example)。

## 命令

```bash
npm run dev         # tsx watch 后端（前端需先 npm run build）
npm run build       # tsc：dist/ + public/assets/
npm run typecheck
npm test            # Vitest：单元 + 模拟 bridge 集成测试
npm start
npm run smoke:bridge -- ../../packages/agent-bridge   # 可选：拉真实 bridge 做端到端验证
```

`smoke:bridge` 需要平台已启动（默认 `http://127.0.0.1:8788`），并通过 `OPC_URL` 覆盖地址。
它会新建一个临时设备身份、把真实 `agent-bridge` 连上来、选一个 ready 的 Agent 执行 `--version`。

真实插件端到端（启动临时 opc_hub + 真实 agent-bridge + 本地 OPC 插件 + headless Chromium）：

```bash
npm run build
(cd ../../packages/agent-bridge && npm run build)
(cd ../../packages/opc-maintenance && npm run build)   # 含 packages/agent-bridge-plugin-opc
(cd ../../packages/opc-capabilities && npm run build && npm run manifest)
npm run e2e:plugin                 # 含无头浏览器 UI
npm run e2e:plugin -- --skip-ui    # 只跑命令/API 链路
```

需要本机可启动 Chromium。精简 Linux 缺少 `libnspr4` / `libnss3` / `libasound` 时，`e2e:plugin`
会自动调用 `scripts/setup-chromium-libs.sh`，用 `apt-get download + dpkg-deb -x` 解压到
`~/.cache/opc-hub/chromium-libs`，**不需要 sudo**。也可以手动准备：

```bash
npm run setup:chromium
# 或指定缓存目录
OPC_CHROME_LIBS_DIR=/tmp/opc-chrome-libs npm run setup:chromium
```

脚本会自动设置本次浏览器的 `LD_LIBRARY_PATH`；仍可通过 `PLAYWRIGHT_CHROMIUM` 指定其他 Chromium。

## 能力层与项目（平台侧扩展）

设备维护已迁移到 `agent-bridge` 的 `opc` 插件：

```text
设备详情 → 设备维护
  → 平台发送 plugin（opc v1）
  → agent-bridge 调用 opc-maintenance
  → 维护工具安装/回滚/扫描/删除
  → 平台落库、审批、审计、重试
```

不再通过编程助手执行维护命令，也不再下发 `OPC_DEPLOY` / `OPC_PROJECT` 的 `run_task` 模板。

- 安装/回滚：`capabilities.install` / `capabilities.rollback`
- 项目扫描：`projects.scan`
- 项目记录删除：`projects.forget`（默认 dry-run，`apply` 需审批 + 本地开关）
- 设备未声明 `opc` 插件时返回明确错误，不回退到 LLM

项目是平台侧概念；`run_task` 仍然只接收 `cwd`，协议没有项目实体。历史项目候选数据仍可查看和导入。

### 连接后自动扫描

设备 hello 成功后，hub 会主动触发两个只读方法：

- `capabilities.status`：结果写入 `device_capabilities`，刷新设备详情里的能力层状态
- `projects.scan`：结果写入 `project_candidates`；其中 **路径存在** 的项目会自动导入为
  `projects`（来源 `auto-scan`），路径已不存在的旧记录只保留为候选，供设备详情页确认

它由 hub 发起，而不是插件主动上报：`plugin` 是 request/response 协议，hub 负责落库、去重、
限流、重试和审批。自动扫描同一设备 60s 内最多触发一次；设置
`AUTO_SCAN_ON_CONNECT=false` 可关闭。

项目管理页的每一行都可以点击进入项目详情，展示所属设备、cwd、默认 Agent、最近任务，
并支持下发任务、编辑和删除。

## 端点

### 绑定（bridge 调用）

| 方法 | 路径 |
| --- | --- |
| GET/POST | `/bridge/authorize` |
| GET/POST | `/bridge/device` |
| POST | `/api/bridge/token` |
| POST | `/api/bridge/device-code` |
| POST | `/api/bridge/device-token` |

### WebSocket

```
/api/bridge/ws?deviceId=bd_<32 hex>&Authorization: Bearer <device_token>
```

### 看板 API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/health` | 存活/版本/在线设备数（无需令牌） |
| GET | `/api/overview` | 汇总计数、容量、Agent 数 |
| GET | `/api/devices` | 设备列表 |
| GET | `/api/devices/:id` | 设备详情 + 连接历史 + 容量采样 + 近期任务 |
| POST | `/api/devices/:id/scan` | 下发 `scan` |
| POST | `/api/devices/:id/ping` | 下发 `ping` |
| GET | `/api/tasks` | 任务列表（`deviceId` / `status` / `limit` / `before`） |
| POST | `/api/tasks` | 下发 `run_task`（支持 `Idempotency-Key`） |
| GET | `/api/tasks/:id` | 任务 + 最近事件 + 交互 |
| GET | `/api/tasks/:id/events` | 增量事件（`afterId`） |
| POST | `/api/tasks/:id/cancel` | 下发 `cancel_task` |
| POST | `/api/tasks/:id/interactions/:requestId/respond` | 下发 `task_interaction_response`（permission / form） |
| POST | `/api/tasks/:id/sync` | 下发 `get_task` 补取历史 |
| GET | `/api/events` | SSE 实时事件流 |
| GET | `/metrics` | Prometheus 文本 |
| GET | `/api/config` | 能力层 ref / commit 默认值 |
| GET | `/api/devices/:id/capabilities` | 能力层状态 |
| GET/POST | `/api/devices/:id/maintenance` | 维护请求列表 / 提交（`plugin` 下发） |
| GET | `/api/maintenance/:id` | 维护请求详情 |
| POST | `/api/maintenance/:id/approve` | 批准待审批的危险维护请求 |
| POST | `/api/maintenance/:id/reject` | 拒绝待审批请求 |
| POST | `/api/maintenance/:id/retry` | 重试已结束的维护请求 |
| GET | `/api/devices/:id/project-candidates` | 项目候选列表 |
| GET/POST | `/api/projects` | 项目列表 / 新建 |
| GET | `/api/projects/:id/detail` | 项目详情 + 所属设备 + 同 cwd 最近任务 |
| GET | `/api/projects/:id/profile` | 通过 `opc` 插件检测项目 profile / 推荐 skills |
| GET | `/api/projects/:id/capabilities` | 读取项目级能力安装状态 |
| POST | `/api/projects/:id/capabilities/install` | 提交项目级能力安装（`capabilities.install`，可能进入审批） |
| PATCH/DELETE | `/api/projects/:id` | 编辑 / 删除 |
| POST | `/api/projects/import` | 从候选导入 |

## 安全模型

- **默认只监听回环**。非回环部署必须设置 `ADMIN_TOKEN`。
- `device_token` / `refresh_token` / 授权码 / 设备码**只存 SHA-256**；日志不打印 Authorization 或查询串。
- 授权码 10 分钟、设备码 10 分钟、一次性消费；`redirect_uri` 只允许回环 `/callback`。
- 管理令牌可通过 `Authorization: Bearer`、`x-admin-token`、`?token=`（SSE）或 Cookie 提供。
- 前端所有动态文本走 `textContent`，CSP 禁止外部脚本与内联脚本。
- 不 spawn 外部进程；`run_task.args` 以数组下发，不拼 shell。

## 目录

```
src/
  main.ts              装配与优雅退出
  config.ts            环境变量
  protocol/            wire 类型与运行期守卫
  store/database.ts    SQLite schema 与查询
  services/            绑定、设备、任务、上行处理、SSE 总线
  http/                路由、静态文件、绑定页面
  ws/gateway.ts        WebSocket 生命周期
  web/                 浏览器端 TypeScript（编译到 public/assets）
test/                  Vitest 单元 + 集成测试
docs/                  实施计划、协议覆盖台账
public/               index.html / styles.css / 编译产物
```

设计约束与项目规则见 [`AGENTS.md`](AGENTS.md)。

## 已知边界

- artifact 分块上传/下载只记录元数据事件，不实现 CAS 传输。
- `auth-url` 交互暂不提供响应按钮；permission / form 已支持任务详情页响应。
- 多轮 `send_message` 的看板 UI 未开放；前端类型与服务端命令已建模。
- 多用户/租户体系未实现，当前单租户 `local-admin`。
- bridge 断线期间的日志不会被重放；平台用 `platform_note` 显式标记缺口。
- 旧的能力层部署/回滚/项目发现助手 prompt 入口已下线；维护操作统一走 `plugin`。
- 设备未启用 `opc` 插件时，维护入口返回明确错误，不生成助手任务。
