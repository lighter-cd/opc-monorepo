/**
 * docblock-writer.ts — 源码注释写回工具（零 LLM，纯字符串操作）。
 *
 * 自愈闭环（docblock-pipeline.ts）的落盘层：把 LLM 生成/翻译的中文摘要
 * 写回源码。两类写回:
 *   - PHP 缺失 → 定义行前插入单行 docblock（"/*" 开头，结尾为星号加斜杠）
 *   - PHP 语种不符 → 定位现有 docblock 整块（"/*" 开头行到结尾行），
 *     重建摘要首句，@tag 行原样保留（@param/@return/@throws 及跨行续行）
 *   - shell 缺失 → 定义行前插入 "# 摘要。"
 *   - shell 语种不符 → 替换函数上方注释块的第一条内容行
 *
 * 缩进沿用原 docblock / 定义行。替换按 startLine 由调用方保证降序。
 */

/** 装饰线（# ==== / # ---- 等纯分隔行）。 */
const DECOR_RE = /^#?[\s=*#\-]{6,}$/;

/** 单行摘要里的关闭序列（星号加斜杠）会提前结束 PHPDoc，转义处理。 */
function escapePhpDoc(text: string): string {
  return text.replace(/\*\//g, "*\\/");
}

/** 压缩换行为单行（LLM 摘要不应含换行，防御性处理）。 */
function singleLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** 向上定位 PHP docblock 范围 [start, end]（0-based 闭区间）；无则 null。 */
function locatePhpDocblock(lines: string[], startLine: number): [number, number] | null {
  let idx = startLine - 2;
  while (idx >= 0 && lines[idx].trim() === "") idx--;
  if (idx < 0 || !lines[idx].trimEnd().endsWith("*/")) return null;
  const end = idx;
  let start = end;
  while (start >= 0 && !lines[start].trimStart().startsWith("/**")) start--;
  if (start < 0) return null;
  return [start, end];
}

/**
 * 写回 PHP 注释。existing=true 时替换现有 docblock（保留 @tag），
 * 否则插入单行。返回写回结果。
 */
export function writePhpDocblock(
  lines: string[],
  startLine: number,
  newSummary: string,
): "replaced" | "inserted" | "skipped" {
  const summary = singleLine(newSummary);
  if (!summary) return "skipped";
  const loc = locatePhpDocblock(lines, startLine);
  if (loc) {
    const [start, end] = loc;
    const block = lines.slice(start, end + 1);
    const indent = block[0].slice(0, block[0].length - block[0].trimStart().length);
    // 拆 @tag 行：首个 @ 行之后的全部内容行原样保留（含跨行续行与空行分隔）。
    const tags: string[] = [];
    let seenTag = false;
    for (const l of block.slice(1, -1)) {
      const s = l.trim();
      if (s === "*") {
        if (seenTag) tags.push("");
        continue;
      }
      if (s.startsWith("* @")) {
        seenTag = true;
        tags.push(s.slice(2).trim());
      } else if (seenTag) {
        tags.push(s.startsWith("*") ? s.slice(2) : s);
      }
    }
    const out: string[] = [];
    if (tags.length > 0) {
      out.push(indent + "/**", indent + " * " + summary, indent + " *");
      for (const t of tags) out.push(t ? indent + " * " + t : indent + " *");
      out.push(indent + " */");
    } else {
      // 无 @tag → 单行（规范："无 @tag 时允许单行"）。
      out.push(indent + "/** " + escapePhpDoc(summary) + " */");
    }
    lines.splice(start, end - start + 1, ...out);
    return "replaced";
  }
  // 无紧贴 docblock → 尝试注释区合并：docblock 与 @tag 独立注释行（如
  // `// @dataProvider`）被隔开的布局，合并为紧贴方法的单一 docblock
  // （PHPUnit 只读紧贴方法上方的 docblock，隔开会导致 @dataProvider 失效）。
  // 注释区内无 @ 标签 → 跳过（不擅自动普通说明注释）。
  const region = collectCommentRegion(lines, startLine);
  if (region) {
    const merged = rebuildMergedDocblock(lines, region, summary);
    if (merged) {
      lines.splice(region[0], region[1] - region[0] + 1, ...merged);
      return "replaced";
    }
    return "skipped";
  }
  // 上方无注释 → 插入单行（幂等防御已由注释区判断覆盖）。
  const indent = lines[startLine - 1]?.match(/^\s*/)?.[0] ?? "";
  lines.splice(startLine - 1, 0, `${indent}/** ${escapePhpDoc(summary)} */`);
  return "inserted";
}

/** 插入行上方最近非空行是否已是注释（幂等防御）。 */
function hasCommentAbove(lines: string[], idx: number): boolean {
  let i = idx - 1;
  while (i >= 0 && lines[i].trim() === "") i--;
  if (i < 0) return false;
  const t = lines[i].trimStart();
  return t.startsWith("/**") || t.startsWith("/*") || t.startsWith("*") ||
    (t.startsWith("#") && !t.startsWith("#!"));
}

/** 行是否为注释（//、#、/*、/**、* 开头或结尾为星号加斜杠）。 */
function isCommentLine(t: string): boolean {
  return (
    t.startsWith("//") || t.startsWith("#") ||
    t.startsWith("/**") || t.startsWith("/*") || t.startsWith("*") ||
    t.endsWith("*/")
  );
}

/**
 * 收集 startLine 上方连续注释区 [top, bottom]（0-based 闭区间，注释行之间
 * 允许空行间隔）；上方无注释返回 null。
 */
function collectCommentRegion(lines: string[], startLine: number): [number, number] | null {
  let i = startLine - 2;
  let bottom = -1;
  while (i >= 0) {
    const t = lines[i].trim();
    if (t === "") {
      i--;
      continue;
    }
    if (isCommentLine(t)) {
      if (bottom < 0) bottom = i;
      i--;
      continue;
    }
    break;
  }
  if (bottom < 0) return null;
  return [i + 1, bottom];
}

/** 剥注释行外壳（开头 /**、*、//、# 与结尾星号加斜杠），返回内容文本。 */
function stripCommentLine(raw: string): string {
  let t = raw.trim();
  t = t
    .replace(/^\/\*\*?/, "")
    .replace(/\*\/$/, "")
    .replace(/^\*\s?/, "")
    .replace(/^\/\/\s?/, "")
    .replace(/^#\s?/, "");
  return t.trim();
}

/**
 * 将注释区（docblock 与独立注释行混合）合并重建为紧贴方法的单一 docblock：
 * 摘要首句 + 原样保留的 @tag（@dataProvider 等，含跨行续行）。注释区内无
 * @ 标签返回 null（维持跳过防御——不擅自动普通说明注释）。
 */
function rebuildMergedDocblock(
  lines: string[],
  region: [number, number],
  summary: string,
): string[] | null {
  const [top, bottom] = region;
  const indent = lines[top].match(/^\s*/)?.[0] ?? "";
  const tags: string[] = [];
  let seenTag = false;
  for (let i = top; i <= bottom; i++) {
    const content = stripCommentLine(lines[i]);
    if (content === "") {
      if (seenTag) tags.push("");
      continue;
    }
    if (content.startsWith("@")) {
      seenTag = true;
      tags.push(content);
    } else if (seenTag) {
      tags.push(content); // @tag 的跨行续行（如 @param 的多行描述）
    }
  }
  const clean = tags.filter((t) => t !== "");
  if (clean.length === 0) return null;
  const out: string[] = [indent + "/**", indent + " * " + summary, indent + " *"];
  for (const t of clean) out.push(indent + " * " + t);
  out.push(indent + " */");
  return out;
}

/** 写回 shell 注释。kind="script" 时插入位置为文件头部（跳过 shebang）。 */
export function writeShellComment(
  lines: string[],
  startLine: number,
  newSummary: string,
  kind: "function" | "script" = "function",
): "replaced" | "inserted" | "skipped" {
  const summary = singleLine(newSummary);
  if (!summary) return "skipped";

  if (kind === "script") {
    // 头部：跳过 shebang 与装饰线后插入。
    const idx = lines[0]?.startsWith("#!") ? 1 : 0;
    lines.splice(idx, 0, `# ${summary}`);
    return "inserted";
  }

  // 函数级：从定义行向上收集连续 # 行，替换第一条非 banner 内容行。
  const block: number[] = [];
  let i = startLine - 2;
  while (i >= 0 && lines[i].trimStart().startsWith("#")) {
    block.push(i);
    i--;
  }
  block.reverse();
  const contentIdx = block.filter((j) => {
    const t = lines[j].trim();
    return t.startsWith("#") && !DECOR_RE.test(t) && t !== "#";
  });
  if (contentIdx.length > 0) {
    const j = contentIdx[0];
    lines[j] = lines[j].replace(/^(\s*)#.*$/, `$1# ${summary}`);
    return "replaced";
  }
  // 无注释块 → 插入（幂等防御：上方最近非空行已是注释则跳过）。
  if (hasCommentAbove(lines, startLine - 1)) return "skipped";
  const indent = lines[startLine - 1]?.match(/^\s*/)?.[0] ?? "";
  lines.splice(startLine - 1, 0, `${indent}# ${summary}`);
  return "inserted";
}
