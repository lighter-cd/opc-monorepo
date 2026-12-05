# 技术架构文档

> 🚧 骨架——由 ARCH/DESIGN 阶段填充。本文档只记录**与业务逻辑无关**的技术形态：
> 技术栈、设计模式、服务器拓扑、前后端架构模式。

## 0. 技能声明
> **必填**：在本小节以列表形式逐行列出本项目 `init` 时自动装载的技能 id
> （并列引用，无主次），例如：
>
>     - lnmp-docker
>     - lnmp-unittest
>
> 也可在文件顶部 YAML frontmatter 写 `skills: [id1, id2]`。
> `opc-agent init` 会读取本段自动判别技能，**无需在命令行传 --skill**。
> **本节为空时**，init 退化为按技术栈关键词自动推断（不保证准确），
> 推断不出则以明确错误提示回来补全本节。

## 1. 系统类型与架构风格
### 1.1 端侧形态
*   **全栈**
    *   后端形态：`[单体 / 微服务 / Serverless]`，部署：`[单点 / 集群 / 分布式]`
    *   前端形态：`[H5 / 桌面GUI / 移动端App / CLI / 小程序]`
*   **单端** (仅前端或仅后端独立运行)
    *   形态：`[H5 / 桌面GUI / CLI / 浏览器插件]`
### 1.2 通信架构
*   请求-响应模式：`[同步 RESTful / GraphQL]`
*   实时通信：`[WebSocket / SSE / 长轮询]`
*   异步事件驱动：`[消息队列 / 事件总线]`
## 2. 技术栈
### 2.1 后端技术栈
*   **开发**：
    *   **语言**：`[php / node / python / go / java / c# / rust]`
    *   **开发框架**：`[slim / laravel / express / fastapi / gin / springboot / nestjs]`
    *   **设计模式**：
        *   架构模式：`[单体 / 微服务]`
        *   应用分层：`[传统分层 / MVC / 六边形架构 / 整洁架构]`
        *   领域与数据流：`[事务脚本 / DDD / CQRS]`
        *   代码级实践：`[仓储模式 / 策略模式 / 依赖注入 (DI)]`
*   **数据**：        
    *   **数据存储**：
        *   关系型：`[MySQL / PostgreSQL]`
        *   缓存：`[Redis / Memcached]`
        *   文档/宽表：`[MongoDB / Cassandra]`
        *   搜索引擎：`[Elasticsearch / OpenSearch]`
    *   **数据访问**：`[ORM (MyBatis/GORM/Prisma) / 原生SQL / 查询构建器]`
*   **测试框架**：`[JUnit / PyTest / Jest / PHPUnit]`
*   **横切关注点**
    *   **安全架构**
        *   身份认证：`[JWT / Session-Cookie / OAuth2.0]`
        *   访问控制：`[RBAC / ABAC]`
        *   数据安全：`[数据库字段加密 / 敏感数据哈希 (如 bcrypt)]`
    *   **可观测性**
        *   日志收集：`[ELK / Loki]`
        *   指标监控：`[Prometheus / 云监控]`（QPS、延迟、CPU/内存）
        *   链路追踪：`[SkyWalking / Jaeger]`
    *   **性能与高可用**
        *   限流降级：`[网关限流 / 熔断器]`
        *   异步与削峰：`[消息队列死信队列 / 延迟队列]`
### 2.2 前端技术栈
*   **开发**：
    *   **语言**：`[JavaScript / TypeScript / Dart / Rust(WASM)]`
    *   **开发框架**：`[Vue / React / Angular / Svelte / Electron / Tauri]`
    *   **UI组件库**：`[ElementPlus / AntDesign / TailwindCSS / MaterialUI]`
    *   **状态管理**：`[Pinia / Redux / Zustand / Vuex]`
    *   **设计模式**：
        *   架构模式：`[MVC / MVP / MVVM]`
        *   状态管理：`[单向数据流 (Redux) / 响应式 (Proxy) / 原子化]`
        *   组件模式：`[容器-展示组件 / 自定义Hooks (Composables) / 组合优于继承]`
*   **测试框架**：`[Jest / Vitest / Cypress / Playwright]`
*   **横切关注点**
    *   **安全防护**
        *   XSS/CSRF 防护：`[CSP 策略 / HttpOnly Cookie / Token 头部校验]`
        *   凭证存储：`[内存存储 / HttpOnly Cookie / LocalStorage(需加密)]`
    *   **可观测性 (前端监控)**
        *   错误收集：`[Sentry / 自研错误边界捕获]`（JS异常、资源加载失败）
        *   性能监控：`[Web Vitals 采集 / 首屏时间 / 接口耗时]`
        *   用户行为：`[无痕埋点 / 手动埋点 (如神策、Mixpanel)]`
    *   **性能优化**
        *   加载策略：`[路由懒加载 / 组件按需加载 / 骨架屏]`
        *   缓存策略：`[浏览器强缓存 / 协商缓存 / Service Worker 离线缓存]`
### 2.3 协作与通信
*   **前后端协议**：`[HTTP/RESTful / GraphQL / gRPC / WebRTC]`
*   **API契约管理**：`[OpenAPI/Swagger / Postman / Apifox]`
*   **整合测试 (E2E)**：`[Cypress / Playwright / Selenium]`
### 2.4 运维与基础设施栈
*   **云服务**：`[AWS / 阿里云 / 腾讯云 / 私有云 / 自建机房]`
*   **容器与编排**：`[Docker / Docker Compose / Kubernetes (K8s)]`
*   **CI/CD 流水线**：`[GitHub Actions / GitLab CI / Jenkins / ArgoCD]`
*   **后端部署模式**：`[裸机 / 容器化 / Serverless (Lambda/云函数)]`
*   **前端发行方式**：`[静态资源 CDN / 安装包 / 应用市场 / NPM包]`
## 3. 架构拓扑图
> 使用文本或 Mermaid 语法描绘系统组件间的连接关系。
```mermaid
graph TD
    Client[前端客户端] --> CDN[静态资源 CDN]
    Client -->|HTTP/S| Gateway[API网关 / 负载均衡]
    Gateway --> Service1[后端服务 A]
    Gateway --> Service2[后端服务 B]
    Service1 --> Cache[(缓存 Redis)]
    Service1 --> DB[(数据库 MySQL)]
    Service2 --> MQ[消息队列]
    MQ --> Service3[异步处理服务]
```
## 4. 环境划分
*   **DEV (开发环境)**：本地或共享开发环境，允许不稳定。
*   **TEST/QA (测试环境)**：独立部署，供QA进行功能和集成测试。
*   **STAGING (预发环境)**：与生产环境配置一致，连接生产数据快照，用于发布前验证。
*   **PROD (生产环境)**：正式对外服务的环境。

