/**
 * Records each live session's status in core, so other windows and the
 * session list can show it (plans/design/session-runtime.md, section 5,
 * "Where it is stored").
 *
 * One subscriber diffs `deriveStatus` per live runtime and writes on
 * transitions only:
 *   - a status is never written twice in a row for a session;
 *   - writes for one session are at least `minIntervalMs` apart (1 s), the
 *     first change of a burst goes at once and the last one follows when
 *     the interval has passed;
 *   - the end of a turn (done, failed, stopped, paused) is written at once,
 *     and a runtime that closes writes its last status once;
 *   - an empty new session is never written.
 *
 * The first look at the store, when the writer starts, only records what
 * each session already is: it is not a transition.
 *
 * Core stores `working | needs-you | done | failed | stopped | paused`
 * (MS0 `SessionStatus`). `queued` is written as `working` and `new` is not
 * written; the live status keeps both.
 *
 * Nothing starts this yet: no user path parks a session before pull
 * request 7, and the message that carries the write is not in core.
 */
import type { RootState } from "../store";
import { selectLiveRuntimeIds, selectRuntime } from "./scope";
import {
  deriveStatus,
  liveFlagsOf,
  type LiveFlags,
  type SessionStatus,
} from "./status";
import type { SessionRuntime } from "./runtime";

export type DurableStatus = Exclude<SessionStatus, "new" | "queued">;

/** What core can hold for a status, or undefined when nothing is written */
export function durableStatus(s: SessionStatus): DurableStatus | undefined {
  if (s === "new") return undefined;
  return s === "queued" ? "working" : s;
}

/** Where a status goes: the one place that talks to core */
export interface StatusSink {
  writeStatus(
    sessionId: string,
    status: DurableStatus,
    at: number,
  ): void | Promise<void>;
}

/**
 * THE BINDING TO CORE. Not wired: there is no message for it on this base.
 *
 * The follow-up needs, in core, a protocol entry such as
 *   "history/setRunFields": [{ id: string; fields: SessionRunFields }, BaseSessionMetadata]
 * in `core/protocol/core.ts` (and the webview-to-core passthrough list),
 * and a handler in `core/core.ts` that calls
 * `HistoryManager.setRunFields(id, fields)` (MS0 branch
 * `feat/ms0-session-groundwork`). Then this function becomes
 *   writeStatus: (id, status, at) =>
 *     ideMessenger.request("history/setRunFields", { id, fields: { status, statusAt: at } })
 * `setRunFields` throws for an id that is not listed yet (a session is
 * listed once its first save lands); the sink keeps the status as unwritten
 * on a rejection, so the next change tries again.
 */
export function coreStatusSink(): StatusSink {
  return { writeStatus: () => undefined };
}

export interface StatusWriterStore {
  getState(): RootState;
  subscribe(listener: () => void): () => void;
}

export interface StatusWriterOptions {
  /** Least time between two writes for one session. Default 1000 */
  minIntervalMs?: number;
  now?: () => number;
  /** Work outside the store that keeps a session busy. Default: the registries */
  liveFlags?: (runtime: SessionRuntime) => LiveFlags;
}

export interface StatusWriter {
  /** Looks at the store now; called by the subscription on every change */
  check(): void;
  /** Writes whatever is held back */
  flush(): void;
  /** Stops listening and flushes */
  dispose(): void;
}

interface Entry {
  /** What core holds, as far as this writer knows (written, or found at start) */
  known: DurableStatus | undefined;
  /** The derived status at the last look */
  seen: SessionStatus;
  pending?: { status: DurableStatus; at: number };
  timer?: ReturnType<typeof setTimeout>;
  lastWriteAt?: number;
}

const TURN_END = new Set<SessionStatus>([
  "done",
  "failed",
  "stopped",
  "paused",
]);

/** What a closed runtime reads as: its work was aborted */
function statusAtClose(seen: SessionStatus): SessionStatus {
  return seen === "working" ||
    seen === "queued" ||
    seen === "needs-you" ||
    seen === "paused"
    ? "stopped"
    : seen;
}

export function startStatusWriter(
  store: StatusWriterStore,
  sink: StatusSink,
  options: StatusWriterOptions = {},
): StatusWriter {
  const minIntervalMs = options.minIntervalMs ?? 1000;
  const now = options.now ?? Date.now;
  const liveFlags = options.liveFlags ?? liveFlagsOf;
  const entries = new Map<string, Entry>();

  function write(id: string, e: Entry): void {
    if (e.timer) clearTimeout(e.timer);
    e.timer = undefined;
    const p = e.pending;
    e.pending = undefined;
    if (!p || p.status === e.known) return;
    const before = e.known;
    e.known = p.status;
    e.lastWriteAt = now();
    const failed = () => {
      // Unwritten: the next change looks different from what core holds
      if (e.known === p.status) e.known = before;
    };
    try {
      void Promise.resolve(sink.writeStatus(id, p.status, p.at)).catch(failed);
    } catch {
      failed();
    }
  }

  function change(id: string, e: Entry, status: SessionStatus, at: number) {
    const durable = durableStatus(status);
    if (durable === undefined || durable === e.known) {
      // Back to what core holds, or nothing to write: drop what was held
      if (e.timer) clearTimeout(e.timer);
      e.timer = undefined;
      e.pending = undefined;
      return;
    }
    e.pending = { status: durable, at };
    const since = e.lastWriteAt === undefined ? Infinity : at - e.lastWriteAt;
    if (TURN_END.has(status) || since >= minIntervalMs) {
      write(id, e);
    } else if (!e.timer) {
      e.timer = setTimeout(() => write(id, e), minIntervalMs - since);
    }
  }

  function look(initial: boolean): void {
    const state = store.getState();
    const liveIds = new Set(selectLiveRuntimeIds(state));
    const at = now();
    for (const id of liveIds) {
      const rt = selectRuntime(state, id);
      if (!rt) continue;
      const status = deriveStatus(rt, liveFlags(rt));
      let e = entries.get(id);
      if (!e) {
        e = {
          known: initial ? durableStatus(status) : undefined,
          seen: status,
        };
        entries.set(id, e);
        if (initial) continue;
      } else if (e.seen === status) continue;
      e.seen = status;
      change(id, e, status, at);
    }
    for (const [id, e] of entries) {
      if (liveIds.has(id)) continue;
      change(id, e, statusAtClose(e.seen), at);
      write(id, e);
      entries.delete(id);
    }
  }

  look(true);
  const unsubscribe = store.subscribe(() => look(false));
  return {
    check: () => look(false),
    flush: () => {
      for (const [id, e] of entries) write(id, e);
    },
    dispose: () => {
      unsubscribe();
      for (const [id, e] of entries) write(id, e);
      entries.clear();
    },
  };
}
