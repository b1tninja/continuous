import type { McpElicitRequest } from "core/context/mcp/mcpElicitationIde";

/**
 * The forms MCP servers have asked this window to show, oldest first. The
 * oldest is on screen; the others wait behind it, so two forms arriving at
 * once never overwrite each other. A small external store: core's request
 * arrives in ParallelListeners (always mounted), the chat renders the head.
 */
let queue: readonly McpElicitRequest[] = [];
const listeners = new Set<() => void>();

function publish(next: readonly McpElicitRequest[]) {
  queue = next;
  listeners.forEach((l) => l());
}

export const mcpElicitationQueue = {
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  getSnapshot(): readonly McpElicitRequest[] {
    return queue;
  },
  /** A request already queued (same id) is kept as it is. */
  add(request: McpElicitRequest) {
    if (queue.some((q) => q.requestId === request.requestId)) return;
    publish([...queue, request]);
  },
  remove(requestId: string) {
    if (!queue.some((q) => q.requestId === requestId)) return;
    publish(queue.filter((q) => q.requestId !== requestId));
  },
  clear() {
    publish([]);
  },
};
