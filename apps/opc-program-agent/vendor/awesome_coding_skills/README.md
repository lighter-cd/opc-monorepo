[中文版](./README-CN.md) | English

# AI Coding Assistant — PHP Skills

## Skill Inventory

This project contains the following PHP-related AI skills (in `skills_cn/` for Chinese, `skills_en/` for English):

| Skill | Type | Purpose |
|-------|------|---------|
| `lnmp-docker` | Infrastructure | Configure and debug LNMP Docker environments (`skills_cn` Chinese / `skills_en` English) |
| `lnmp-unittest` | Testing | PHPUnit unit testing (PHP-only, `skills_cn` Chinese / `skills_en` English) |
| `thinkphp-8` | Framework | ThinkPHP 8 project conventions (directory layout, routing, config templates, `skills_cn` Chinese / `skills_en` English) |
| `slimframework-4` | Framework | Slim Framework 4 micro-framework conventions (PSR-7, DI, routing, middleware, `skills_cn` Chinese / `skills_en` English) |
| `backend-apitest` | Testing | API functional testing (bash + curl, language-agnostic, `skills_cn` Chinese / `skills_en` English) |
| `backend-pagetest` | Testing | Page integration testing (bash + curl, language-agnostic, with assert_all_links, `skills_cn` Chinese / `skills_en` English) |
| `playwright-e2e` | Testing | Frontend browser end-to-end testing (Playwright, `skills_cn` Chinese / `skills_en` English) |
| `cronbackup-docker` | Operations | Scheduled database backup for LNMP Docker (`skills_cn` Chinese / `skills_en` English) |
| `wx-native-builder` | Framework | WeChat native mini program development |

---

## Skill Validation System

Each skill must pass an **automated contract check** after creation or modification to ensure delivery quality. The `validate_skill.sh` script implements the following 8-layer cross-validation:

### 8-Layer Check Details

| # | Check Name | Command / Implementation | Issues Detected |
|---|-----------|------------------------|-----------------|
| **A** | YAML Frontmatter | `sed` extracts `---` region, checks `name` and `description` | Skill cannot be recognized/triggered by AI |
| **B** | Shell Syntax | `bash -n` on all `.sh` and `.template` files | Script syntax errors, broken on delivery |
| **C** | ShellCheck Compliance | Optional, silently reports `SC2xxx` issues | Unreferenced variables, portability issues |
| **D** | File Reference Consistency | Extracts all `See:` paths from SKILL.md, verifies files exist | Documentation references deleted/renamed files |
| **E** | NGINX_PORT Consistency | Global scan for `:-80}` old default | Port numbers inconsistent across files |
| **F** | Template Placeholder Documentation | Extracts `{{placeholder}}` patterns | Undocumented magic values in templates |
| **G** | assert_all_links Coverage | Counts `do_page_curl GET` vs `assert_all_links` calls | Page tests missing mandatory link validation |
| **H** | Directory Structure Integrity | Checks `examples/`, `references/` and other required directories | Missing user reference materials |

### Validation Workflow

```bash
# Example: manual checks for each skill
# 1. Check YAML frontmatter
head -5 skills_cn/backend-apitest/SKILL.md | grep -E "^name:|^description:"

# 2. Check Shell syntax
bash -n skills_cn/backend-apitest/examples/*.sh.template

# 3. Check NGINX_PORT consistency
grep -r 'NGINX_PORT:-80}' skills_cn/ skills_en/ 2>/dev/null || echo "All using 8080"

# 4. Check skills_cn has Chinese, skills_en has none
grep -rP '[\x{4e00}-\x{9fff}]' skills_en/ 2>/dev/null && echo "WARNING: English version contains Chinese" || echo "English version is clean"
```

### Validation Principles

1. **Hard gates:** Checks A, B, D, E, H must all pass. Exit code is 1 when `FAIL > 0`.
2. **Informational only:** Checks C (ShellCheck not installed), F (template placeholders), G (link coverage) do not block but require human attention.
3. **Cross-skill consistency:** `SKILL.md`, example files, and defaults must be consistent across different skills.
4. **Ship-ready:** Template files (`.template`) must not contain syntax errors when delivered to users.

### Real-World Cases

| Issue | Caught By | Fix |
|-------|-----------|-----|
| `See:` paths in SKILL.md were incomplete (contained backticks) | D | `sed` added backtick stripping |
| Some example files had old `NGINX_PORT:-80}` after split | E | Globally unified to `:-8080}` |
| `dashboard_test.sh` had hardcoded ThinkPHP content instead of template placeholders | F | Replaced with `{{page_name}}`, `{{page_route}}` etc. |
| Newly created `backend-pagetest` was missing `references/` directory | H | Added directory structure |
| `lnmp-test` references pointed to deleted old paths after cross-skill split | D | Updated to relative paths to sub-skills |

---

## Skill Development Standards

### Language Versions

All testing skills maintain **bilingual versions**:

- `skills_cn/<skill-name>/` — Chinese version (retains customary English keywords)
- `skills_en/<skill-name>/` — English version

The directory structure is identical across versions. Only descriptive content in `SKILL.md`, `CHANGELOG.md`, and `references/` differs by language. Code template files (`.sh.template`, `.xml.template`, etc.) are shared as-is.

### Directory Structure Requirements

```
skills_cn/<skill-name>/        skills_en/<skill-name>/
  SKILL.md              # Skill documentation (YAML frontmatter must be complete)
  CHANGELOG.md          # Changelog
  examples/             # Example files (required, shared across languages)
  references/           # Reference documents (optional, recommended for complex skills)
```

### SKILL.md Structure Format Selection

Choose the documentation structure that best fits the skill type. This repository uses the following format system:

| Skill Type | Recommended Format | Applicable Skills | Rationale |
|-----------|-------------------|-------------------|-----------|
| **Setup-oriented** (build from scratch) | **SOP (Standard Operating Procedure)** | lnmp-docker, lnmp-unittest, backend-apitest, backend-pagetest, playwright-e2e | Multi-step operations with strict order dependencies |
| **Extension-oriented** (insert into existing) | Incremental template | cronbackup-docker | Adds a piece to existing setup, not from scratch |
| **Diagnostic-oriented** (troubleshooting) | Decision tree | *(future)* | Symptom \u2192 cause \u2192 resolution path |
| **Reference-oriented** (concept explanation) | Topic chapters | references/*.md | No steps, organized by topic |

#### SOP Standard Structure

All setup-oriented skills follow this 5-section template:

```
## Overview (When to Use / When NOT to Use)
## Standard Operating Procedure (SOP)
  ### Step 1 \u2013 Step 5 (each step: Read template first, then generate)
## Core Rules (Quick Reference)
## Notes (Key Pitfalls)
## Related Skills
```

**Core principle:** SKILL.md keeps only the SOP skeleton with minimal illustrative code. Complete example code lives in `examples/` templates. Detailed reference documentation lives in `references/`. They are linked via `See:` cross-references.

#### Format Selection Principles

1. **No one-size-fits-all** \u2014 Different skill types need different document structures.
2. **But same-type skills must be consistent** \u2014 All setup-oriented skills use the same SOP structure, reducing cognitive load.
3. **Classify first, format second** \u2014 Determine the skill type before creating it.
4. **The three-part combo** \u2014 Regardless of format, `SKILL.md` + `examples/` + `references/` is the standard package.

### SKILL.md Frontmatter Specification

```yaml
---
name: <skill-name>        # Must match the directory name
description: "<one-line description of when this skill triggers>"  # Must include core keywords for semantic matching
---
```

### Changelog Specification

```markdown
# CHANGELOG
- YYYY-MM-DD v<N>: <short title>
  - <change point 1>
  - <change point 2>
```

### Default Value Conventions

| Parameter | Default | Description |
|-----------|---------|-------------|
| `NGINX_PORT` | `8080` | Nginx host mapped port |
| `MYSQL_ROOT_PASSWORD` | `root_secret` | MySQL root password |
| `BASE_URL` | `http://localhost:${NGINX_PORT:-8080}` | HTTP service base URL |
| `MAX_LINKS_TO_CHECK` | `50` | Maximum links to validate per page test |
