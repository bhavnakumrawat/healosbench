import type { TokenUsage } from "@test-evals/shared";

const PRICING: Record<string, { input: number; output: number; cacheRead: number; cacheWrite: number }> = {
  "claude-haiku-4-5-20251001": {
    input: 0.80 / 1_000_000,
    output: 4.00 / 1_000_000,
    cacheRead: 0.08 / 1_000_000,
    cacheWrite: 1.00 / 1_000_000,
  },
  "claude-sonnet-4-20250514": {
    input: 3.00 / 1_000_000,
    output: 15.00 / 1_000_000,
    cacheRead: 0.30 / 1_000_000,
    cacheWrite: 3.75 / 1_000_000,
  },
};

const DEFAULT_PRICING = PRICING["claude-haiku-4-5-20251001"];

export function calculateCost(usage: TokenUsage, model: string): number {
  const pricing = PRICING[model] ?? DEFAULT_PRICING;
  return (
    usage.input_tokens * pricing.input +
    usage.output_tokens * pricing.output +
    usage.cache_read_input_tokens * pricing.cacheRead +
    usage.cache_creation_input_tokens * pricing.cacheWrite
  );
}
