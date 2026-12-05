/**
 * Requirement text parsing: split into requirement blocks and extract
 * the declared id from each.
 *
 * Format convention — every requirement MUST declare a unique, readable
 * id as a bracketed slug on its first line; a requirement without one is
 * a hard error (the CLI validates and exits):
 *
 *   ## [user-register] 用户注册功能     ← heading
 *   1. [order-payment] 订单支付          ← numbered list item
 *   [refund] 退款流程                    ← plain paragraph / `---` block
 *
 * Ids are lowercase alphanumeric slugs (user-register, order-payment).
 * The LLM must echo these ids verbatim; normalizeRequirementIds() then
 * guards uniqueness/format as a fallback.
 */

export interface RequirementBlock {
  /** Declared id (`[slug]` marker), undefined when the block carries none. */
  id?: string;
  /** Block title (text after the id marker). */
  title: string;
  /** Full block text. */
  text: string;
}

/** `[slug]` marker, lowercase alphanumeric + hyphens. */
const ID_RE = /^\[([a-z0-9]+(?:-[a-z0-9]+)*)\]\s*(.*)$/;
/** Horizontal rule: pure boundary marker, never part of a block. */
const RULE_RE = /^\s*-{3,}\s*$/;
/** Document title: a lone top-level `#` heading, skipped entirely. */
const DOC_TITLE_RE = /^#\s+/;
/** Requirement block starts: `##`+ headings, numbered list items, `---` rules. */
const BLOCK_START_RE = /^(?:#{2,6}\s+|\s*\d+[.)]\s+|-{3,}\s*$)/;

/**
 * Split the text into blocks (heading / numbered list item / `---` rule
 * boundaries) and extract the `[id]` marker from each block's first line.
 * A lone top-level `#` heading is treated as a document title, not a block.
 */
export function parseRequirementBlocks(text: string): RequirementBlock[] {
  const blocks: RequirementBlock[] = [];
  let current: string[] = [];

  const flush = (): void => {
    const raw = current.join("\n").trim();
    if (!raw) return;
    const first = raw.split("\n")[0].trim();
    const stripped = first.replace(/^#{2,6}\s+/, "").replace(/^\s*\d+[.)]\s+/, "");
    const m = stripped.match(ID_RE);
    blocks.push({
      id: m?.[1],
      title: m?.[2]?.trim() ?? stripped,
      text: raw,
    });
    current = [];
  };

  for (const line of text.split("\n")) {
    if (DOC_TITLE_RE.test(line)) continue; // 一级标题 = 文档标题，跳过
    if (BLOCK_START_RE.test(line)) {
      flush();
      if (RULE_RE.test(line)) continue; // `---` 只作边界，不进块内容
    }
    current.push(line);
  }
  flush();
  return blocks;
}
