import { idleWithin } from "./mcpCallReady";

/**
 * When the tool list of a 2026-07-28 server is read again (TR29). Such a
 * server sends no `tools/list_changed`. Its `tools/list` answer says in
 * `ttlMs` how long the list may be taken as fresh. Once that has passed, the
 * list is read again the next time it is needed: when a turn starts, or
 * before a call to one of its tools. Never on a timer, which the
 * specification advises against, and at most once a minute per server.
 */
export const MCP_RELIST_MIN_GAP_MS = 60_000;

/**
 * How long a call waits for that read. Nobody announced a change, so a read
 * that takes longer does not hold the call back: the list known so far counts.
 */
export const MCP_RELIST_CALL_WAIT_MS = 5_000;

/** How long one page of that read may take. */
export const MCP_RELIST_TIMEOUT_MS = 15_000;

/**
 * The longest a list is taken as fresh, whatever the server says. The MCP
 * SDKs for TypeScript and Python draw the same line, so that no server pins
 * its list for good.
 */
export const MCP_MAX_TTL_MS = 24 * 60 * 60 * 1000;

/** `ttlMs` of an answer. Absent, negative or not a number is 0: stale at once. */
export function ttlOf(result: unknown): number {
  const ttl = (result as { ttlMs?: unknown } | null | undefined)?.ttlMs;
  return typeof ttl === "number" && ttl > 0 ? Math.min(ttl, MCP_MAX_TTL_MS) : 0;
}

/** JSON-RPC's "method not found" and "invalid params". */
const STALE_SIGNS = new Set<unknown>([-32601, -32602]);

const watched = new Set<ToolListAge>();

/** The age of one connection's tool list. */
export class ToolListAge {
  /** When the last read began, whether or not it succeeded. */
  private triedAt: number | undefined;
  /** When the first of the pages read stops being fresh. */
  private staleAt = 0;
  private reload: (() => Promise<void>) | undefined;
  private running: Promise<void> | undefined;
  private runningSince = 0;
  private ended = false;

  /** A page of `tools/list` arrived. One asked for without a cursor begins a list. */
  notePage(result: unknown, first: boolean, now = Date.now()): void {
    const staleAt = now + ttlOf(result);
    if (first) {
      this.triedAt = now;
      this.staleAt = staleAt;
    } else {
      this.staleAt = Math.min(this.staleAt, staleAt);
    }
  }

  /**
   * A call failed. When the server does not know the tool or its parameters,
   * the list may be out of date before its time is up.
   */
  noteCallError(error: unknown): void {
    if (STALE_SIGNS.has((error as { code?: unknown } | null)?.code)) {
      this.staleAt = 0;
    }
  }

  /** From here on `reload` reads the list again when it is stale. */
  watch(reload: () => Promise<void>): void {
    if (this.ended) return;
    this.reload = reload;
    watched.add(this);
  }

  /** The connection is over. */
  end(): void {
    this.ended = true;
    this.reload = undefined;
    watched.delete(this);
  }

  isDue(now = Date.now()): boolean {
    return (
      !!this.reload &&
      this.triedAt !== undefined &&
      now >= this.staleAt &&
      now - this.triedAt >= MCP_RELIST_MIN_GAP_MS
    );
  }

  /** The read that is running or starts now; undefined when none is due. Never rejects. */
  refresh(): Promise<void> | undefined {
    if (this.running) return this.running;
    const reload = this.reload;
    if (!reload || !this.isDue()) return undefined;
    const now = Date.now();
    this.triedAt = now;
    this.runningSince = now;
    const running: Promise<void> = Promise.resolve()
      .then(reload)
      .catch(() => {})
      .finally(() => {
        if (this.running === running) this.running = undefined;
      });
    this.running = running;
    return running;
  }

  /**
   * Before a call: waits for the read that is due, within a bound counted
   * from its start, so later calls do not each wait again for a slow one.
   */
  async beforeCall(signal?: AbortSignal): Promise<void> {
    if (!this.refresh()) return;
    const left = this.runningSince + MCP_RELIST_CALL_WAIT_MS - Date.now();
    if (left <= 0) return;
    await idleWithin(() => this.running, left, signal);
  }
}

/** The age kept by a stateless client; undefined for any other client. */
export function toolListAgeOf(client: unknown): ToolListAge | undefined {
  const age = (client as { toolListAge?: unknown } | null | undefined)
    ?.toolListAge;
  return age instanceof ToolListAge ? age : undefined;
}

/** A turn starts: every stale tool list is read again. Never rejects. */
export async function relistStaleTools(): Promise<void> {
  await Promise.all([...watched].map((age) => age.refresh()));
}

/** The same, when a model request begins a turn: its newest message is the person's. */
export function relistStaleToolsFor(
  messages: readonly { role?: string }[] | undefined,
): void {
  if (!watched.size || !Array.isArray(messages)) return;
  const newest = [...messages].reverse().find((m) => m?.role !== "system");
  if (newest?.role === "user") void relistStaleTools();
}
