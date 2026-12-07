/**
 * The context-length slider moves between notches, not through every whole
 * number: the sizes models are published at (8K, 32K, 128K, 200K, 1M), plus
 * the model's own published window and whatever is set now, so neither is
 * ever out of reach or silently rounded away.
 */

/** Sizes worth stopping at, in tokens. */
export const BASE_NOTCHES: readonly number[] = [
  4_096, 8_192, 16_384, 32_768, 65_536, 131_072, 200_000, 262_144, 524_288,
  1_000_000, 2_000_000,
];

/**
 * The notches for one model: the base sizes, the published window and the
 * current value (when given), ascending and without repeats. A notch within 3% of another is dropped in favour of the model's own number (published,
 * then current), so 128,000 replaces 131,072 on a model published at 128,000
 * instead of showing both.
 */
export function contextNotches(input: {
  published?: number;
  current?: number;
}): number[] {
  const own = [input.current, input.published].filter(
    (n): n is number => Number.isInteger(n) && (n as number) > 0,
  );
  const base = BASE_NOTCHES.filter(
    (b) => !own.some((o) => Math.abs(o - b) / b <= 0.03),
  );
  return [...new Set([...base, ...own])].sort((a, b) => a - b);
}

/** The index of the notch closest to `value` (ties go to the smaller). */
export function nearestNotchIndex(
  notches: readonly number[],
  value: number,
): number {
  if (notches.length === 0) return 0;
  let best = 0;
  for (let i = 1; i < notches.length; i++) {
    if (Math.abs(notches[i] - value) < Math.abs(notches[best] - value)) {
      best = i;
    }
  }
  return best;
}

/** 8,192 -> "8K", 131,072 -> "128K", 200,000 -> "200K", 1,050,000 -> "1.05M". */
export function formatNotch(tokens: number): string {
  if (tokens >= 1_000_000) {
    const m = tokens / 1_000_000;
    return `${Number.isInteger(m) ? m : Number(m.toFixed(2))}M`;
  }
  if (tokens >= 1_000) {
    // 8,192 and 131,072 are "8K" and "128K" as models name them; any other
    // number (128,000, 163,840) is thousands.
    const binary = (tokens & (tokens - 1)) === 0;
    const k = binary ? tokens / 1_024 : tokens / 1_000;
    return `${Number.isInteger(k) ? k : Number(k.toFixed(1))}K`;
  }
  return String(tokens);
}
