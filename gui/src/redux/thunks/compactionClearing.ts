import type { ModelDescription } from "core";
import { CONTEXT_THRESHOLDS } from "core/llm/contextThresholds";
import {
  planClearing,
  type ToolResultClearing,
} from "../../util/clearOldToolResults";
import type { RootState } from "../store";
import {
  estimatedFill,
  forceAtTokens,
  isLocalModel,
  planningWindow,
  usableLastRequest,
} from "./prepareCompaction";

/**
 * The old tool results to clear so the conversation comes down to where a
 * block drop would leave it. Undefined when clearing cannot bring it under
 * the limit.
 */
export function clearingFor(
  state: RootState,
  model: ModelDescription,
): ToolResultClearing | undefined {
  const window = planningWindow(model);
  const fill = estimatedFill(state);
  if (!window || !fill || fill.total <= 0) return undefined;
  const forceAt = forceAtTokens({ window }, model);
  // Both counts can make compaction due, so the larger one decides
  const last = usableLastRequest(state, model);
  const reported = last ? last.inputTokens + last.outputTokens : 0;
  const scale = Math.max(1, reported / fill.total);
  const used = fill.total * scale;
  const shares = CONTEXT_THRESHOLDS[isLocalModel(model) ? "local" : "cloud"];
  const target = Math.min(forceAt, window * shares.dropTo);
  if (used < target) return undefined;
  const clearing = planClearing(
    state.session.history,
    (used - target) / scale,
    Math.max(1, (used - forceAt) / scale),
    model.model,
  );
  return (
    clearing && { ...clearing, tokens: Math.round(clearing.tokens * scale) }
  );
}
