[English](./README.md) | 中文

# AI 编程助手 — PHP 相关技能

## 技能清单

本项目包含以下 PHP 相关 AI 技能（`skills_cn/`）：

| 技能 | 类型 | 用途 |
|------|------|------|
| `lnmp-docker` | 基础设施 | LNMP Docker 环境配置与调试（`skills_cn` 中文 / `skills_en` 英文） |
| `lnmp-unittest` | 测试 | PHPUnit 单元测试（PHP 专用，`skills_cn` 中文 / `skills_en` 英文） |
| `thinkphp-8` | 框架 | ThinkPHP 8 项目规范（目录布局、路由语法、配置模板，`skills_cn` 中文 / `skills_en` 英文） |
| `slimframework-4` | 框架 | Slim Framework 4 微框架规范（PSR-7、DI 容器、路由、中间件，`skills_cn` 中文 / `skills_en` 英文） |
| `backend-apitest` | 测试 | API 功能测试（bash + curl，语言无关，`skills_cn` 中文 / `skills_en` 英文） |
| `backend-pagetest` | 测试 | 页面集成测试（bash + curl，语言无关，含 assert_all_links，`skills_cn` 中文 / `skills_en` 英文） |
| `playwright-e2e` | 测试 | 前端浏览器端到端测试（Playwright，`skills_cn` 中文 / `skills_en` 英文） |
| `cronbackup-docker` | 运维 | LNMP Docker 定时数据库备份（`skills_cn` 中文 / `skills_en` 英文） |
| `wx-native-builder` | 框架 | 微信原生小程序开发 |

---

## 技能校验与验证体系

每个技能在创建或修改后，必须通过一套**自动化契约检查**，确保交付质量。`validate_skill.sh` 实现了以下 8 层交叉验证：

### 8 层检查详解

| # | 检查名称 | 命令/实现 | 捕获的问题 |
|---|---------|-----------|-----------|
| **A** | YAML Frontmatter 校验 | `sed` 提取 `---` 区域，检查 `name` 和 `description` | 技能无法被 AI 识别/触发 |
| **B** | Shell 语法检查 | `bash -n` 对全部 `.sh` 和 `.template` 执行 | 脚本语法错误，交付即报错 |
| **C** | ShellCheck 合规 | 可选安装，静默提示 `SC2xxx` 问题 | 未引用变量、可移植性问题 |
| **D** | 文件引用一致性 | 从 SKILL.md 中提取所有 `See:` 路径，验证文件真实存在 | 文档引用了已删除/重命名的文件 |
| **E** | NGINX_PORT 一致性 | 全局扫描 `:-80}` 旧默认值 | 端口号在不同文件中不一致 |
| **F** | 模板占位符文档化 | 提取 `{{placeholder}}` 模式 | 模板中有无说明的魔法值 |
| **G** | assert_all_links 覆盖率 | 统计 `do_page_curl GET` vs `assert_all_links` 调用数 | 页面测试遗漏了强制链接验证 |
| **H** | 目录结构完整性 | 检查 `examples/`、`references/` 等必备目录 | 缺少用户参考材料 |

### 验证流程

```bash
# 示例：手动检查各技能
# 1. 检查 YAML frontmatter
head -5 skills_cn/backend-apitest/SKILL.md | grep -E "^name:|^description:"

# 2. 检查 Shell 语法
bash -n skills_cn/backend-apitest/examples/*.sh.template

# 3. 检查 NGINX_PORT 一致性
grep -r 'NGINX_PORT:-80}' skills_cn/ skills_en/ 2>/dev/null || echo "全部使用 8080"

# 4. 检查 skills_cn 含中文、skills_en 不含中文
grep -rP '[\x{4e00}-\x{9fff}]' skills_en/ 2>/dev/null && echo "警告：英文版含中文" || echo "英文版纯净"
```

### 校验原则

1. **硬性门槛**：A、B、D、E、H 五项必须全部通过，`FAIL > 0` 时退出码为 1
2. **信息性提示**：C（ShellCheck 未安装）、F（模板占位符）、G（link 覆盖率）不阻塞，但需要人工关注
3. **跨技能一致性**：不同技能的 `SKILL.md`、示例文件、默认值必须保持一致
4. **交付即可用**：用户拿到模板文件（`.template`）不应因语法错误而报错

### 真实案例

| 问题 | 被哪层捕获 | 修复 |
|------|-----------|------|
| SKILL.md 中 `See:` 指向的路径不完整（含反引号） | D | `sed` 增加反引号剥离 |
| 拆分后部分示例文件的 `NGINX_PORT:-80}` 未更新 | E | 全局统一为 `:-8080}` |
| `dashboard_test.sh` 硬编码 ThinkPHP 内容而非模板化 | F | 替换为 `{{page_name}}`、`{{page_route}}` 等占位符 |
| 新创建的 `backend-pagetest` 缺少 `references/` 目录 | H | 补齐目录结构 |
| 跨技能拆分后 `lnmp-test` 引用指向已删除的旧路径 | D | 更新为指向子技能的相对路径 |

---

## 技能开发规范

### 语言版本

目前三个测试技能同时维护**中英文双版本**：

- `skills_cn/<skill-name>/` — 中文版（保留习惯性英文关键词）
- `skills_en/<skill-name>/` — 英文版

目录下的文件结构一致，仅 SKILL.md、CHANGELOG.md、references/ 中的描述性文字语言不同。代码模板文件（`.sh.template`、`.xml.template` 等）保持一致。

### 目录结构要求

```
skills_cn/<skill-name>/        skills_en/<skill-name>/
  SKILL.md              # 技能文档（YAML frontmatter 必须完整）
  CHANGELOG.md          # 变更日志
  examples/             # 示例文件（必须，语言间共享）
  references/           # 参考文档（可选，复杂技能建议有）
```

### SKILL.md 结构格式选择

根据技能类型选择最适合的文档结构，当前仓库采用以下体系：

| 技能类型 | 推荐格式 | 适用技能 | 说明 |
|---------|---------|---------|------|
| **构建型**（从零搭建） | **SOP（标准操作程序）** | lnmp-docker、lnmp-unittest、backend-apitest、backend-pagetest、playwright-e2e | 有严格顺序依赖的多步操作，从零到一的构建流程 |
| **扩展型**（插入现有系统） | 增量模板 | cronbackup-docker | 在现有项目基础上"插入"一段，而非从零创建 |
| **诊断型**（排错） | 决策树 | *（未来）* | 症状 → 原因 → 解决的决策路径 |
| **参考型**（概念解释） | 主题章节 | references/*.md | 无步骤，按主题组织知识 |

#### SOP 标准结构

所有构建型技能统一采用以下 5 段式结构：

```
## 概述（适用场景 / 不适用场景）
## 操作指令（SOP）
  ### 第 1 步～第 5 步（每步先 Read 模板，再生成内容）
## 核心规则（快速参考）
## 注意事项（关键陷阱）
## 相关技能
```

**核心原则：** SKILL.md 只保留 SOP 骨架和少量示意代码，完整的示例代码放入 `examples/` 模板文件，详细的参考文档放入 `references/`。通过 `参考：` 引用链接串联。

#### 格式选择原则

1. **不要一刀切** —— 不同类型的技能需要不同的文档结构
2. **但同一类型的技能要保持一致** —— 所有构建型技能使用同一套 SOP 结构，降低认知负担
3. **先分类，再定格式** —— 创建新技能前先判断它属于哪种类型
4. **目录三件套** —— 无论哪种格式，`SKILL.md` + `examples/` + `references/` 是标准组合

### SKILL.md Frontmatter 规范

```yaml
---
name: <skill-name>        # 必须匹配目录名
description: "<一句话描述该技能的触发场景>"  # 必须包含核心关键词以支持语义匹配
---
```

### 变更日志规范

```markdown
# CHANGELOG
- YYYY-MM-DD v<N>: <简短标题>
  - <具体变更点 1>
  - <具体变更点 2>
```

### 默认值约定

| 参数 | 默认值 | 说明 |
|------|--------|------|
| `NGINX_PORT` | `8080` | Nginx 宿主机映射端口 |
| `MYSQL_ROOT_PASSWORD` | `root_secret` | MySQL root 密码 |
| `BASE_URL` | `http://localhost:${NGINX_PORT:-8080}` | HTTP 服务基址 |
| `MAX_LINKS_TO_CHECK` | `50` | 页面测试最大链接验证数 |

