/**
 * T-shirt sized cost / time estimation for planned tasks.
 * Heuristic fallback when the LLM estimate is unavailable.
 */

export type TShirtSize = "S" | "M" | "L" | "XL";

export interface TokenEstimate {
  tshirt: TShirtSize;
  tokens: number;
  hours: number;
  costUsd: number;
}

/** Rough token cost per 1K tokens (DeepSeek flash tier, both in+out). */
const USD_PER_1K_TOKENS = 0.002;

const COMPLEXITY_HINTS: Array<{ re: RegExp; size: TShirtSize }> = [
  { re: /migrat|refactor|schema|multi|integrat|end.?to.?end/i, size: "XL" },
  { re: /api|service|module|endpoint|database|query|complex|auth/i, size: "L" },
  { re: /fix|bug|update|add|edit|small|minor/i, size: "M" },
];

/** Estimate complexity of a single task description. */
export function estimateComplexity(description: string): TShirtSize {
  for (const hint of COMPLEXITY_HINTS) {
    if (hint.re.test(description)) return hint.size;
  }
  return "S";
}

const TOKENS_PER_TASK: Record<TShirtSize, number> = {
  S: 800,
  M: 2000,
  L: 5000,
  XL: 12000,
};

const HOURS_PER_TASK: Record<TShirtSize, number> = {
  S: 0.5,
  M: 1.5,
  L: 4,
  XL: 8,
};

/** Overall estimate from a list of task descriptions. */
export function estimateTasks(descriptions: string[]): TokenEstimate {
  const sizes = descriptions.map(estimateComplexity);
  const tokens = sizes.reduce((sum, s) => sum + TOKENS_PER_TASK[s], 0);
  const hours = sizes.reduce((sum, s) => sum + HOURS_PER_TASK[s], 0);

  // Overall size = largest task size.
  const rank: Record<TShirtSize, number> = { S: 0, M: 1, L: 2, XL: 3 };
  let tshirt: TShirtSize = "S";
  for (const s of sizes) {
    if (rank[s] > rank[tshirt]) tshirt = s;
  }

  return {
    tshirt,
    tokens,
    hours: Number(hours.toFixed(1)),
    costUsd: Number(((tokens / 1000) * USD_PER_1K_TOKENS).toFixed(4)),
  };
}
