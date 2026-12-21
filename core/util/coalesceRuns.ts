/**
 * Runs `run` for a burst of requests at most twice: one run at a time, and
 * a request that arrives while one runs is folded into a single run after
 * it. A config reload per MCP tool-list change (a server loading and
 * unloading tool groups) otherwise started a whole reload per change, each
 * one asking every server again, overlapping on a busy machine.
 */
export function coalesceRuns(run: () => Promise<unknown>): () => void {
  let running = false;
  let again = false;
  const start = () => {
    running = true;
    again = false;
    void run()
      .catch(() => {})
      .finally(() => {
        running = false;
        if (again) start();
      });
  };
  return () => {
    if (running) {
      again = true;
      return;
    }
    start();
  };
}
