#!/usr/bin/env node
/**
 * 把当前目录 package.json 的 patch 版本号加 1。
 *
 * 只改顶层 "version" 字段，保留文件其余格式：
 *   0.0.0 -> 0.0.1
 *   1.2.3 -> 1.2.4
 *
 * 用法（在包目录内）：
 *   node ../../scripts/bump-build-version.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const pkgPath = resolve(process.cwd(), 'package.json');
const text = readFileSync(pkgPath, 'utf8');

let pkg;
try {
  pkg = JSON.parse(text);
} catch (error) {
  console.error(`[bump] 无法解析 ${pkgPath}: ${error.message}`);
  process.exit(1);
}

const current = pkg.version;
if (typeof current !== 'string') {
  console.error(`[bump] ${pkgPath} 缺少 version 字段`);
  process.exit(1);
}

const match = text.match(/^([ \t]*"version"[ \t]*:[ \t]*")([^"]*)(")/m);
if (!match || match[2] !== current) {
  console.error(`[bump] 无法在 ${pkgPath} 中定位顶层 version 字段`);
  process.exit(1);
}

const parts = current.split('.');
if (parts.length !== 3 || !parts.every((part) => /^\d+$/.test(part))) {
  console.error(`[bump] 只支持 x.y.z 形式的数字版本，当前为 ${current}`);
  process.exit(1);
}

parts[2] = String(Number(parts[2]) + 1);
const next = parts.join('.');
const updated =
  text.slice(0, match.index) +
  match[1] +
  next +
  match[3] +
  text.slice(match.index + match[0].length);

writeFileSync(pkgPath, updated);
console.log(`[bump] ${pkg.name}: ${current} -> ${next}`);
