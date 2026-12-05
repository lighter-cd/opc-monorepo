/**
 * 解析器注册表 — 按文件类型分派。
 *
 * 分派规则：
 *   - .php → PhpParser（docker 容器，nikic/php-parser AST 级）；
 *     容器不可用时降级 RegexParser（正则版 PHP 提取）
 *   - 其他可识别类型 → RegexParser
 *   - 不可识别 → 返回 null（摄取层回退文件级 LLM 摘要）
 *
 * 专有解析器按规模演进：PHP 先行，后续可扩展
 * TypeScript（ts-morph / oxc）等更多语言。
 */

import type { Parser } from "./types.ts";
import { RegexParser } from "./regex-parser.ts";

const regex = new RegexParser();

/** 是否为 PHP 文件（专用解析器覆盖）。 */
export function isPhpFile(filePath: string): boolean {
  return /\.php$/i.test(filePath);
}

/**
 * 取单文件解析器。PHP 返回特殊标记（调用方走批量容器路径），
 * 其余返回 regex parser；null = 无法识别类型。
 */
export function getParser(filePath: string): Parser | null {
  const base = filePath.split("/").pop() ?? "";
  if (isPhpFile(base)) return regex; // 调用方用 isPhpFile 判断走容器批量
  return regex.parse(filePath, "") !== null ? regex : null;
}
