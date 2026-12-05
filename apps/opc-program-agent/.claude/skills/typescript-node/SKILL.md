---
name: typescript-node
description: Node.js + TypeScript CLI 项目规范（erasableSyntaxOnly，nodenext）
structureRules:
  src: src
  entry: src/index.ts
  cli: src/cli.ts
  tests: tests
fileRolePrompts:
  src/index.ts: 这是项目的入口文件，负责启动 CLI。
  src/cli.ts: 这是 CLI 命令定义文件，使用 citty 定义命令与参数。
  src/*.ts: 这是 TypeScript 源码文件，遵循 nodenext + erasableSyntaxOnly 规范。
  tests/*: 这是测试文件。
ingestPriority: [entry, cli, src]
---
# 约定

- TypeScript: module nodenext, strict, erasableSyntaxOnly（禁用参数属性等需编译的语法）
- 导入路径必须带 .ts 扩展名
- 代码使用中文注释
