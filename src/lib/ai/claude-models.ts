/**
 * The Claude models resume generation can use, called directly through the
 * Anthropic API (src/lib/ai/anthropic.ts) rather than through OpenRouter.
 *
 * Client-safe: the Generation page lists these, with their prices, for the
 * super admin to choose from. Every one thinks before it answers (adaptive
 * thinking); the effort setting decides how much.
 *
 * Prices are US dollars per million tokens, from Anthropic's price list.
 * Writing to the prompt cache costs 1.25× input; reading from it is the
 * cacheRead price. Thinking is billed as output.
 */

export type ClaudeModel = {
  id: string;
  label: string;
  note: string;
  price: { input: number; output: number; cacheRead: number };
};

export const CLAUDE_MODELS: ClaudeModel[] = [
  {
    id: "claude-opus-5-5",
    label: "Claude Opus 5.5",
    note: "The best writing for the price — recommended",
    price: { input: 4, output: 20, cacheRead: 0.2 },
  },
  {
    id: "claude-sonnet-5-5",
    label: "Claude Sonnet 5.5",
    note: "Faster and half the price, still strong writing",
    price: { input: 2, output: 10, cacheRead: 0.2 },
  },
  {
    id: "claude-haiku-5-5",
    label: "Claude Haiku 5.5",
    note: "Fastest and cheapest",
    price: { input: 0.1, output: 0.5, cacheRead: 0.01 },
  },
  {
    id: "claude-fable-5-1",
    label: "Claude Fable 5.1",
    note: "Anthropic's most capable model — slowest and priciest",
    price: { input: 10, output: 50, cacheRead: 0.25 },
  },
];

/**
 * Models a declined request can be re-run on by Anthropic's server-side
 * fallback, priced so a rescued call's cost is still known.
 */
const FALLBACK_PRICES: Record<string, ClaudeModel["price"]> = {
  "claude-opus-5": { input: 5, output: 25, cacheRead: 0.5 },
  "claude-opus-4-8": { input: 5, output: 25, cacheRead: 0.5 },
};

/** How hard the model thinks. Higher is better writing, slower and dearer. */
export const CLAUDE_EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export type ClaudeEffort = (typeof CLAUDE_EFFORTS)[number];

export const EFFORT_LABELS: Record<ClaudeEffort, string> = {
  low: "Low — quickest",
  medium: "Medium",
  high: "High — recommended",
  xhigh: "Extra high",
  max: "Max — slowest",
};

/** A Claude model id as the Anthropic API names it — `claude-…`, no vendor prefix (OpenRouter ids are `vendor/model`). */
export const isClaudeModel = (id: string) => /^claude-[a-z0-9-]+$/.test(id);

export const claudeModel = (id: string) => CLAUDE_MODELS.find((m) => m.id === id);

export function claudePrice(id: string): ClaudeModel["price"] | null {
  return claudeModel(id)?.price ?? FALLBACK_PRICES[id] ?? null;
}

export const isClaudeEffort = (value: string): value is ClaudeEffort =>
  (CLAUDE_EFFORTS as readonly string[]).includes(value);
