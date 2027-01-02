import { compactionSummaryReplyTokens } from "core/llm/contextThresholds";
import type {
  CompactionPlan,
  PlanCompactionInput,
} from "core/util/compactionPlan";
import { freshPlan, planAtBoundary } from "core/util/compactionSpan";

/**
 * Whether a compaction at a given boundary frees enough room. A boundary
 * chosen at the prepare threshold stays put while the tail grows, so by the
 * time compaction is due the tail can be most of the window again.
 */

type PlanInput = Omit<PlanCompactionInput, "previous">;

/**
 * The longest tail a summary made earlier may keep, as a share of the force
 * line. Past it a new summary is made at a later boundary.
 */
export const HELD_TAIL_SHARE = 0.4;

/** The summary a compaction of `plan` is expected to write. */
export function expectedSummaryTokens(plan: CompactionPlan): number {
  return Math.min(
    compactionSummaryReplyTokens(plan.window),
    Math.ceil(plan.tokens.span / 8),
  );
}

/** About how large the prompt is once `plan` is applied. */
export function expectedAfter(plan: CompactionPlan): number {
  return plan.tokens.head + expectedSummaryTokens(plan) + plan.tokens.tail;
}

/** Whether `plan` leaves the tail too long to be worth applying. */
export function tailTooLong(plan: CompactionPlan, forceAt: number): boolean {
  return (
    plan.tokens.tail > forceAt * HELD_TAIL_SHARE ||
    expectedAfter(plan) >= forceAt
  );
}

/**
 * A later boundary than `plan`'s, when `plan` would leave too long a tail
 * and moving the boundary helps. Undefined when `plan` is good enough or
 * nothing later exists.
 */
export function laterPlan(
  input: PlanInput,
  plan: CompactionPlan,
  forceAt: number,
): CompactionPlan | undefined {
  if (!tailTooLong(plan, forceAt)) return undefined;
  const fresh = freshPlan({ ...input, window: plan.window });
  if (!fresh || fresh.spanEnd <= plan.spanEnd) return undefined;
  // A move that frees little is not worth a new summary, unless it is what
  // brings the prompt under the force line
  const rescues =
    expectedAfter(plan) >= forceAt && expectedAfter(fresh) < forceAt;
  if (!rescues && plan.tokens.tail - fresh.tokens.tail < forceAt * 0.1) {
    return undefined;
  }
  return fresh;
}

/**
 * The plan at the boundary a held summary was made for, or undefined when
 * that boundary is gone or has fallen too far behind.
 */
export function heldPlan(
  input: PlanInput,
  spanEnd: number,
  forceAt: number,
): CompactionPlan | undefined {
  const held = planAtBoundary(input, spanEnd);
  if (!held) return undefined;
  return laterPlan(input, held, forceAt) ? undefined : held;
}
