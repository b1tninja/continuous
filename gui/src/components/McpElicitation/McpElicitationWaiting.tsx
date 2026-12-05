import { useSyncExternalStore } from "react";
import { useNavigate } from "react-router-dom";
import { mcpElicitationQueue } from "../../util/mcpElicitationQueue";
import { ROUTES } from "../../util/navigation";

/**
 * Shown on every page but the chat while an MCP server's question waits in the
 * chat's queue: the form itself lives in the chat, so this says so and goes
 * there. Without a waiting question it renders nothing.
 */
export function McpElicitationWaiting() {
  const queue = useSyncExternalStore(
    mcpElicitationQueue.subscribe,
    mcpElicitationQueue.getSnapshot,
  );
  const navigate = useNavigate();
  const first = queue[0];
  if (!first) return null;
  const more = queue.length - 1;
  return (
    <div
      role="status"
      data-testid="mcp-elicitation-waiting-banner"
      className="mx-1 mb-1 box-border flex items-center gap-1 rounded border border-solid border-link px-2 py-1 text-xs"
    >
      <span className="min-w-0 flex-1 break-words">
        {first.server} is waiting for your answer
        {more > 0 ? ` (and ${more} more)` : ""}.
      </span>
      <button
        type="button"
        data-testid="mcp-elicitation-open-chat"
        className="cursor-pointer rounded border border-solid border-transparent bg-primary px-1.5 py-0.5 text-xs text-primary-foreground hover:brightness-125"
        onClick={() => navigate(ROUTES.HOME)}
      >
        Open the chat
      </button>
    </div>
  );
}
