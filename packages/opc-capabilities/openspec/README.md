# OpenSpec

本目录保存 `opc-capabilities` 的变更提案与能力规格。

- `project.md`：项目现状、边界、约束；
- `AGENTS.md`：Agent 操作规范；
- `changes/`：活跃提案与归档；
- `specs/`：已归档后的能力规格（当前为初始状态）。

## 校验

```bash
bash scripts/validate-openspec.sh                 # 校验全部活跃提案
bash scripts/validate-openspec.sh <change-id>     # 校验单个提案
```
