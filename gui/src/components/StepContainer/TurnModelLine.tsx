import type { ChatHistoryItem } from "core";
import { describeTurnModel } from "core/util/turnModel";

/**
 * The model, and the reasoning the request asked for, that answered this
 * turn: so a fallback to another model, or an effort that was not the one the
 * person set, can be seen (ROADMAP M7).
 */
export function TurnModelLine({ item }: { item: ChatHistoryItem }) {
  const text = describeTurnModel(item.promptLogs);
  if (!text) return null;
  return (
    <div
      className="mx-2 mt-1 truncate text-right text-xs text-description-muted"
      data-testid="turn-model-line"
      title={`Answered by ${text}`}
    >
      {text}
    </div>
  );
}
