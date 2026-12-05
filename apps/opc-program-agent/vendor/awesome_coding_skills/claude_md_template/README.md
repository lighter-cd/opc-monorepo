# Project Constitution (CLAUDE.md)

## 1. Project Context
- 简述项目：基于 Laravel + LNMP Docker 的业务系统。
- 交付标准：甲方零配置开箱即用，生产环境安全可配。

## 2. Skill Routing & Delegation (核心！)
- [插入上面的路由表]

## 3. Environment Variables Management (宪法级红线)
- 绝对不提交 .env，必须有 ${VAR:-default} 兜底。

## 4. File & Asset Management (宪法级红线)
- .gitignore 只允许追加规则。

## 5. Architecture & Code Boundaries (底线声明)
- 最小化修改，分层架构，禁止自动 commit。

## 6. Security & Quality Red Lines (底线声明)
- 防注入，核心逻辑需测试。