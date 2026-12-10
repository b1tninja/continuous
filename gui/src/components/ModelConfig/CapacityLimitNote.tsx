import type { CapacityEntry } from "core/util/measuredCapacity";
import { useContext, useState } from "react";
import { IdeMessengerContext } from "../../context/IdeMessenger";

/**
 * The size this model's server ran out of room at (core/util/measuredCapacity.ts),
 * under the context length: compaction plans for the lower of the two until
 * the date shown, or until it is cleared here or with
 * `continuous facts --model <model> --clear-capacity`.
 */
export function CapacityLimitNote({
  entry,
  title,
}: {
  entry: CapacityEntry;
  /** The model's title, to clear its limit. */
  title?: string;
}) {
  const ideMessenger = useContext(IdeMessengerContext);
  const [cleared, setCleared] = useState(false);
  if (cleared) {
    return (
      <span className="text-2xs text-description-muted">
        Capacity limit cleared: compaction plans for the window above again.
      </span>
    );
  }
  return (
    <span
      className="text-2xs text-description-muted"
      data-testid="capacity-limit-note"
    >
      {`The server had no room for a conversation at ${entry.failedAt.toLocaleString()} tokens (${entry.readOn}), so compaction plans for ${entry.limit.toLocaleString()} until ${entry.expires}. `}
      <button
        type="button"
        className="cursor-pointer border-none bg-transparent p-0 text-2xs text-link underline"
        onClick={() => {
          void ideMessenger
            .request("llm/clearCapacityLimit", { title })
            .then(() => setCleared(true));
        }}
      >
        Clear
      </button>
    </span>
  );
}
