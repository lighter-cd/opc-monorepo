/**
 * 设计文档收敛（creator 命令）的确定性部分：定位「开放问题（待定）」小节、
 * 解析条目与用户以缩进 `- re:` 写的回答、把已回答条目归并进正文并移除、
 * 生成 ADR 文本。全部为纯函数——LLM 只负责措辞，不参与本文件的逻辑。
 *
 * 约定（目标项目 documents/ 下）：
 *   ## 6. 开放问题（待定）
 *
 *   - 每日解锁次数是否限制为 1 次，待确认。
 *     - re: 限制为每天 1 次。
 */

import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

export interface PendingItem {
  question: string;
  /** 用户 `- re:` 回答（按出现顺序；一题多答时多条）。 */
  answers: string[];
  answered: boolean;
  /** 条目原文行（条目行 + 其下的回答/续行），用于原地重建小节。 */
  raw: string[];
}

export interface PendingSection {
  heading: string; // 原始标题行（含 #）
  level: number;
  /** 标题后、第一个条目前的行（引导语、空行）。 */
  leading: string[];
  items: PendingItem[];
  /** 最后一个条目之后的残余行。 */
  trailing: string[];
}

export interface DocScan {
  /** 绝对路径。 */
  docPath: string;
  /** 相对项目根的路径（用于 ADR 标记）。 */
  relPath: string;
  hasSection: boolean;
  items: PendingItem[];
}

const HEADING_RE = /^(#{1,6})\s+(.*)$/;
/** 容错：`## 6. 开放问题（待定）` / `## 开放问题(待确认)` 等。 */
const PENDING_HEADING_RE = /开放问题.*(待定|待确认|pending)/i;
const ITEM_RE = /^[ ]{0,3}[-*]\s+(.*)$/;
/** 缩进 2+ 空格的子项 `- re: ...`（大小写、空格、全角冒号容错）。 */
const ANSWER_RE = /^[ ]{2,}[-*]\s+re\s*[：:]\s*(.*)$/i;
const FENCE_RE = /^\s*(```|~~~)/;

/** 在文本中定位待定小节（行号区间，end 为开区间）。 */
export function findPendingSection(
  md: string,
): { start: number; end: number; level: number; heading: string } | null {
  const lines = md.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const h = HEADING_RE.exec(lines[i]);
    if (!h) continue;
    if (!PENDING_HEADING_RE.test(h[2])) continue;
    const level = h[1].length;
    let end = lines.length;
    for (let j = i + 1; j < lines.length; j++) {
      const next = HEADING_RE.exec(lines[j]);
      if (next && next[1].length <= level) {
        end = j;
        break;
      }
    }
    return { start: i, end, level, heading: lines[i] };
  }
  return null;
}

/** 解析待定小节的正文（不含标题行）为条目结构。 */
export function parsePendingItems(body: string): {
  leading: string[];
  items: PendingItem[];
  trailing: string[];
} {
  const lines = body.split("\n");
  const leading: string[] = [];
  const items: PendingItem[] = [];
  let current: PendingItem | null = null;
  let inFence = false;

  for (const line of lines) {
    if (FENCE_RE.test(line)) inFence = !inFence;
    if (inFence) {
      if (current) current.raw.push(line);
      else leading.push(line);
      continue;
    }

    const answer = ANSWER_RE.exec(line);
    if (answer && current) {
      current.answers.push(answer[1].trim());
      current.raw.push(line);
      continue;
    }

    const item = ITEM_RE.exec(line);
    if (item && !answer) {
      current = { question: item[1].trim(), answers: [], answered: false, raw: [line] };
      items.push(current);
      continue;
    }

    // 续行 / 空行：归入当前条目，无条目时归 leading（trailing 由调用方按位置切分）。
    if (current) current.raw.push(line);
    else leading.push(line);
  }

  for (const it of items) it.answered = it.answers.length > 0;

  // 末尾的纯空行不算作最后一个条目的一部分。
  const trailing: string[] = [];
  const last = items[items.length - 1];
  if (last) {
    while (last.raw.length > 1 && last.raw[last.raw.length - 1].trim() === "") {
      trailing.unshift(last.raw.pop() as string);
    }
  }
  return { leading, items, trailing };
}

/** 解析整个文档的待定小节。 */
export function parsePendingSection(md: string): PendingSection | null {
  const range = findPendingSection(md);
  if (!range) return null;
  const lines = md.split("\n");
  const body = lines.slice(range.start + 1, range.end).join("\n");
  const { leading, items, trailing } = parsePendingItems(body);
  return { heading: range.heading, level: range.level, leading, items, trailing };
}

/** 用保留的条目重建小节文本（含标题行）。 */
export function rebuildPendingSection(
  section: PendingSection,
  keep: (item: PendingItem) => boolean,
): string {
  const kept = section.items.filter(keep);
  const parts = [section.heading, ...section.leading];
  for (const item of kept) parts.push(...item.raw);
  parts.push(...section.trailing);
  return parts.join("\n");
}

/** 按标题文本（模糊包含）定位任意小节。 */
function findSectionByHeading(
  md: string,
  query: string,
): { start: number; end: number; level: number } | null {
  const needle = normalizeHeading(query);
  const lines = md.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const h = HEADING_RE.exec(lines[i]);
    if (!h) continue;
    if (!normalizeHeading(h[2]).includes(needle)) continue;
    const level = h[1].length;
    let end = lines.length;
    for (let j = i + 1; j < lines.length; j++) {
      const next = HEADING_RE.exec(lines[j]);
      if (next && next[1].length <= level) {
        end = j;
        break;
      }
    }
    return { start: i, end, level };
  }
  return null;
}

/** 归一化标题：去掉 `6. ` 之类编号、标点与空白，便于模糊匹配。 */
function normalizeHeading(text: string): string {
  return text
    .replace(/^\d+(\.\d+)*\.?\s*/, "")
    .replace(/[\s（）()【】\[\]：:，,。.]/g, "")
    .toLowerCase();
}

export interface MergePlan {
  /** 是否删除已回答的待定条目。 */
  removeAnswered: boolean;
  /** 归并后要插入正文的 bullet（按目标小节标题）。 */
  insertions: Array<{ heading: string; bullets: string[] }>;
}

/**
 * 按计划改写文档：只重建待定小节 + 在目标小节末尾追加 bullet，其余字节不动。
 */
export function applyMerge(md: string, plan: MergePlan): string {
  let out = md;

  if (plan.removeAnswered) {
    const range = findPendingSection(out);
    if (range) {
      const lines = out.split("\n");
      const body = lines.slice(range.start + 1, range.end).join("\n");
      const parsed = parsePendingItems(body);
      const rebuilt = rebuildPendingSection(
        {
          heading: range.heading,
          level: range.level,
          leading: parsed.leading,
          items: parsed.items,
          trailing: parsed.trailing,
        },
        (item) => !item.answered,
      );
      const next = [...lines];
      next.splice(range.start, range.end - range.start, ...rebuilt.split("\n"));
      out = next.join("\n");
    }
  }

  for (const ins of plan.insertions) {
    if (!ins.bullets.length) continue;
    const q = normalizeHeading(ins.heading);
    const range = findPendingSection(out);
    const target = findSectionByHeading(out, ins.heading);
    // 不允许把结论插回待定小节本身。
    if (!target || !q) continue;
    if (range && target.start === range.start) continue;

    const lines = out.split("\n");
    let end = target.end;
    while (end > target.start && lines[end - 1].trim() === "") end--;
    const block = [...ins.bullets];
    // 前一行是列表项时直接续接（保持同一列表），否则插一个空行分隔。
    const prev = end > target.start ? lines[end - 1] : "";
    const prevIsListItem = /^\s*([-*]|\d+[.)])\s+/.test(prev);
    if (prev.trim() !== "" && !prevIsListItem) block.unshift("");
    lines.splice(end, 0, ...block);
    out = lines.join("\n");
  }

  return out;
}

/** 待定小节之前最近的一个标题（用作归并归属的兜底小节）。 */
export function headingBeforePending(md: string): string | null {
  const lines = md.split("\n");
  let last: string | null = null;
  for (const line of lines) {
    const h = HEADING_RE.exec(line);
    if (!h) continue;
    if (PENDING_HEADING_RE.test(h[2])) break;
    last = h[2].replace(/^\d+(\.\d+)*\.?\s*/, "").trim();
  }
  return last;
}

/** 读取单篇文档的待定问题。 */
export function scanDocument(docPath: string, projectPath: string): DocScan {
  const md = readFileSync(docPath, "utf-8");
  const section = parsePendingSection(md);
  return {
    docPath,
    relPath: relative(projectPath, docPath).split("\\").join("/"),
    hasSection: section !== null,
    items: section?.items ?? [],
  };
}

/** 遍历 documents/ 下所有 .md（跳过 adr/ 与模板文件）。 */
export function listDocumentFiles(projectPath: string): string[] {
  const docsDir = join(projectPath, "documents");
  const out: string[] = [];
  const walk = (dir: string): void => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name === "adr" || e.name === "node_modules" || e.name.startsWith(".")) continue;
        walk(full);
      } else if (e.name.endsWith(".md")) {
        out.push(full);
      }
    }
  };
  walk(docsDir);
  return out.sort();
}

export function scanDocuments(projectPath: string): DocScan[] {
  return listDocumentFiles(projectPath).map((f) => scanDocument(f, projectPath));
}

// ── ADR ────────────────────────────────────────────────────────────────

export interface AdrContext {
  title: string;
  background: string;
  alternatives: string[];
  choice: string;
  consequences: string[];
  date: string;
  /** 来源文档（相对路径）+ 原问题，写入机读标记用于幂等。 */
  relDocPath?: string;
  question?: string;
}

export function slugify(title: string): string {
  const ascii = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .split("-")
    .filter(Boolean)
    .slice(0, 5)
    .join("-");
  return ascii || "decision";
}

/** ADR 目录里下一个编号（三位补零）。 */
export function nextAdrNumber(adrDir: string): string {
  let max = 0;
  try {
    for (const f of readdirSync(adrDir)) {
      const m = /^adr-(\d{3})-/.exec(f);
      if (m) max = Math.max(max, Number(m[1]));
    }
  } catch {
    // 目录不存在则从头开始
  }
  return String(max + 1).padStart(3, "0");
}

/** 幂等锚：写进 ADR 末尾的 HTML 注释（不发明显式索引，靠扫描派生）。 */
export function adrMarker(relDocPath: string, question: string): string {
  const hash = question.replace(/\s+/g, "").slice(0, 40);
  return `<!-- opc-converge: ${relDocPath}#${hash} -->`;
}

export function collectAdrMarkers(adrDir: string): Set<string> {
  const markers = new Set<string>();
  let files: string[] = [];
  try {
    files = readdirSync(adrDir).filter((f) => f.endsWith(".md"));
  } catch {
    return markers;
  }
  for (const f of files) {
    const text = readFileSync(join(adrDir, f), "utf-8");
    for (const m of text.matchAll(/<!--\s*opc-converge:\s*([^>]*?)\s*-->/g)) {
      markers.add(m[1]);
    }
  }
  return markers;
}

export function renderAdr(nnn: string, ctx: AdrContext): string {
  const alts = ctx.alternatives.length
    ? ctx.alternatives.map((a) => `- ${a}`).join("\n")
    : "- 方案 A：<待补充>\n- 方案 B：<待补充>";
  const cons = ctx.consequences.length
    ? ctx.consequences.map((c) => `- ${c}`).join("\n")
    : "- 正面：<待补充>\n- 负面：<待补充>";
  const marker =
    ctx.relDocPath && ctx.question
      ? `\n${adrMarker(ctx.relDocPath, ctx.question)}\n`
      : "";
  return [
    `# ADR-${nnn}: ${ctx.title}`,
    "",
    "| 元信息 | 值 |",
    "| :--- | :--- |",
    `| 编号 | ADR-${nnn}（递增不重排） |`,
    `| 日期 | ${ctx.date}（决策**当下**记录，不可事后追补） |`,
    "| 状态 | 已接受 |",
    '| 替代 | - |',
    "",
    "## 背景",
    "",
    ctx.background,
    "",
    "## 备选方案",
    "",
    alts,
    "",
    "## 最终选择",
    "",
    ctx.choice,
    "",
    "## 后果",
    "",
    cons,
    "",
    "## 相关 ADR",
    "",
    "- ADR-<NNN>：<标题>",
    marker,
  ].join("\n");
}
