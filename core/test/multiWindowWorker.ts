/**
 * One "window" for core/util/sessionMultiWindow.vitest.ts: its own process,
 * its own HistoryManager and its own in-memory session, as a webview holds
 * it. The test bundles this file and forks it with CONTINUOUS_GLOBAL_DIR set
 * to a throwaway folder. Commands arrive over IPC.
 *
 * `gc <role> <n>` runs GlobalContext reads or writes instead (argv mode).
 */
import type { ChatHistoryItem, Session } from "../index.js";
import { GlobalContext } from "../util/GlobalContext.js";
import { HistoryManager } from "../util/history.js";

type Msg = { seq: number; cmd: string } & Record<string, any>;

function item(role: "user" | "assistant", text: string): ChatHistoryItem {
  return { message: { role, content: text }, contextItems: [] };
}

function runGlobalContext(role: string, n: number): void {
  const g = new GlobalContext();
  let warns = 0;
  console.warn = () => void warns++;
  if (role === "seed") {
    // A large value, so that a write takes measurable time
    g.update(
      "failedDocs",
      Array.from({ length: 500 }, (_, i) => ({
        startUrl: `https://example.invalid/${i}`,
        title: `t${i}`,
      })) as never,
    );
    g.update("indexingPaused", true);
    process.stdout.write(JSON.stringify({ role, warns, thrown: 0 }));
    return;
  }
  let thrown = 0;
  let firstError: string | undefined;
  for (let i = 0; i < n; i++) {
    try {
      if (role === "writerA") {
        g.update("selectedModelsByProfileId", { a: { chat: String(i) } });
      } else if (role === "writerB") {
        g.update("shownDeprecatedProviderWarnings", { [`b${i}`]: true });
      } else {
        g.get("indexingPaused");
      }
    } catch (error) {
      thrown++;
      firstError ??= String((error as Error)?.message ?? error);
    }
  }
  process.stdout.write(JSON.stringify({ role, warns, thrown, firstError }));
}

function runWindow(): void {
  const m = new HistoryManager();
  const diverged: { sessionId: string; copyId: string }[] = [];
  // Absent before the multi-window fix: the scenarios run against either
  (m as any).onSessionDiverged?.((e: { sessionId: string; copyId: string }) =>
    diverged.push({ sessionId: e.sessionId, copyId: e.copyId }),
  );
  console.warn = () => {};
  let cur: Session | undefined;
  let rev: string | null = null;

  async function saveTurn(msg: Msg, index: number, it: ChatHistoryItem) {
    let r: { rev: string | null; needFull?: boolean } = {
      rev: null,
      needFull: true,
    };
    if (rev) {
      r = m.saveDelta({
        sessionId: cur!.sessionId,
        baseRev: rev,
        length: cur!.history.length,
        items: [{ index, item: it }],
        meta: {
          title: cur!.title,
          workspaceDirectory: cur!.workspaceDirectory,
        },
      });
    }
    let full = false;
    if (r.needFull) {
      full = true;
      r = m.save(cur!);
    }
    rev = r.rev;
    if (msg.flushEach) await m.flush(cur!.sessionId);
    if (msg.yieldMs) await new Promise((res) => setTimeout(res, msg.yieldMs));
    else await new Promise((res) => setImmediate(res));
    return full;
  }

  async function handle(msg: Msg): Promise<Record<string, unknown>> {
    switch (msg.cmd) {
      case "mode":
        m.setSessionLog(msg.log);
        return {};
      case "create": {
        cur = {
          sessionId: msg.id,
          title: msg.title ?? "t",
          workspaceDirectory: "/ws",
          history: [],
        };
        for (let i = 0; i < msg.n; i++) {
          cur.history.push(item(i % 2 ? "assistant" : "user", `seed-${i}`));
        }
        rev = m.save(cur).rev;
        await m.flush(msg.id);
        return { len: cur.history.length };
      }
      case "load":
        cur = m.load(msg.id);
        rev = null;
        return { len: cur.history.length };
      case "append": {
        // n turns, each saved as the webview does: a delta when it can
        let fulls = 0;
        for (let i = 0; i < msg.n; i++) {
          const pad = msg.bytes ? "x".repeat(msg.bytes) : "";
          const it = item(
            i % 2 ? "assistant" : "user",
            `${msg.tag}-${i}${pad}`,
          );
          cur!.history.push(it);
          if (await saveTurn(msg, cur!.history.length - 1, it)) fulls++;
        }
        await m.flush(cur!.sessionId);
        return { len: cur!.history.length, fulls, stats: m.sessionLogStats };
      }
      case "replace": {
        // Rewrites item `index` n times with a large body: the log grows
        // past its live size and compacts
        for (let i = 0; i < msg.n; i++) {
          const it = item("user", `${msg.tag}-r${i}${"y".repeat(msg.bytes)}`);
          cur!.history[msg.index] = it;
          await saveTurn(msg, msg.index, it);
        }
        await m.flush(cur!.sessionId);
        return { stats: m.sessionLogStats };
      }
      case "fields": {
        // Rewrites a large field n times (no turn changes): the log grows
        // past its live size and compacts while the other window appends
        for (let i = 0; i < msg.n; i++) {
          cur!.queuedMessages = [
            {
              id: `q${i}`,
              content: `${msg.tag}-f${i}${"y".repeat(msg.bytes)}`,
            },
          ] as never;
          let r: { rev: string | null; needFull?: boolean } = {
            rev: null,
            needFull: true,
          };
          if (rev) {
            r = m.saveDelta({
              sessionId: cur!.sessionId,
              baseRev: rev,
              length: cur!.history.length,
              items: [],
              meta: {
                title: cur!.title,
                workspaceDirectory: cur!.workspaceDirectory,
                queuedMessages: cur!.queuedMessages,
              },
            });
          }
          if (r.needFull) r = m.save(cur!);
          rev = r.rev;
          await new Promise((res) => setTimeout(res, msg.yieldMs ?? 0));
        }
        await m.flush(cur!.sessionId);
        return { stats: m.sessionLogStats };
      }
      case "rename":
        m.rename(msg.id, msg.title);
        await m.flush();
        return {};
      case "flush":
        await m.flush();
        return {};
      case "diverged":
        return { diverged };
      case "exit":
        setTimeout(() => process.exit(0), 10);
        return {};
    }
    throw new Error(`unknown command ${msg.cmd}`);
  }

  process.on("message", (msg: Msg) => {
    handle(msg).then(
      (result) => process.send!({ seq: msg.seq, ok: true, ...result }),
      (e) =>
        process.send!({
          seq: msg.seq,
          ok: false,
          error: String((e as Error)?.message),
        }),
    );
  });
}

if (process.argv[2] === "gc") {
  runGlobalContext(process.argv[3], Number(process.argv[4] ?? 500));
} else {
  runWindow();
}
