/**
 * The same session written by several processes at once: two IDE windows,
 * or a window and the CLI. Each "window" is a child process with its own
 * HistoryManager (core/test/multiWindowWorker.ts) on a throwaway global
 * folder; nothing here touches ~/.continuous.
 *
 * What must hold: no turn of either window is lost (a version that cannot
 * be appended becomes a copy that names the original in `forkedFrom`), no
 * line is damaged, a reader never cuts a file another process writes, a
 * rename is not undone by the other window's next save, a CLI save does not
 * delete the IDE's log, and index/globalContext.json survives concurrent
 * changes.
 */
import { type ChildProcess, execFile, fork } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { build } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const SCENARIO_MS = 120_000;
const ID = "11111111-2222-4333-8444-555555555555";

let workDir: string;
let workerFile: string;

beforeAll(async () => {
  workDir = fs.mkdtempSync(path.join(os.tmpdir(), "multi-window-"));
  workerFile = path.join(workDir, "worker.cjs");
  await build({
    entryPoints: [path.join(__dirname, "..", "test", "multiWindowWorker.ts")],
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node20",
    outfile: workerFile,
    logLevel: "silent",
  });
}, SCENARIO_MS);

afterAll(() => {
  fs.rmSync(workDir, { recursive: true, force: true });
});

function freshGlobalDir(name: string): string {
  const dir = path.join(workDir, name);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function childEnv(dir: string): NodeJS.ProcessEnv {
  return {
    ...process.env,
    CONTINUOUS_GLOBAL_DIR: dir,
    CONTINUE_GLOBAL_DIR: dir,
  };
}

interface Window {
  call(cmd: string, args?: Record<string, unknown>): Promise<any>;
  close(): Promise<void>;
}

function openWindow(dir: string, name: string): Window {
  const child: ChildProcess = fork(workerFile, [], {
    env: childEnv(dir),
    stdio: ["ignore", "ignore", "pipe", "ipc"],
  });
  let seq = 0;
  const waiting = new Map<
    number,
    { resolve: (v: any) => void; reject: (e: Error) => void }
  >();
  let stderr = "";
  child.stderr?.on("data", (d) => (stderr += String(d)));
  child.on("message", (m: any) => {
    const w = waiting.get(m.seq);
    waiting.delete(m.seq);
    if (m.ok) w?.resolve(m);
    else w?.reject(new Error(`${name}: ${m.error}`));
  });
  child.on("exit", (code) => {
    for (const w of waiting.values()) {
      w.reject(new Error(`${name} exited (${code}): ${stderr.slice(-2000)}`));
    }
    waiting.clear();
  });
  return {
    call(cmd, args = {}) {
      return new Promise((resolve, reject) => {
        const s = ++seq;
        waiting.set(s, { resolve, reject });
        child.send({ seq: s, cmd, ...args });
      });
    },
    async close() {
      if (child.exitCode !== null) return;
      const exited = new Promise((r) => child.once("exit", r));
      await this.call("exit").catch(() => {});
      await exited;
    },
  };
}

interface LogFile {
  id: string;
  title?: string;
  forkedFrom?: string;
  header: boolean;
  badLines: number;
  torn: boolean;
  nulBytes: number;
  /** Item texts with the padding cut off: "A-3", "seed-0", ... */
  tags: string[];
}

/** Replays every session log as core/util/sessionLog.ts does. */
function readLogs(dir: string): LogFile[] {
  const folder = path.join(dir, "sessions");
  const out: LogFile[] = [];
  for (const name of fs.readdirSync(folder)) {
    if (!name.endsWith(".jsonl")) continue;
    const raw = fs.readFileSync(path.join(folder, name));
    const text = raw.toString("utf8");
    const items: any[] = [];
    const meta = new Map<string, any>();
    let badLines = 0;
    let header = false;
    let first = true;
    let torn = false;
    let start = 0;
    while (start < text.length) {
      const nl = text.indexOf("\n", start);
      if (nl === -1) {
        torn = true;
        break;
      }
      const line = text.slice(start, nl);
      start = nl + 1;
      if (!line.trim()) continue;
      let rec: any;
      try {
        rec = JSON.parse(line);
      } catch {
        badLines++;
        continue;
      }
      if (first) {
        first = false;
        header = rec.t === "header";
        continue;
      }
      if (rec.t === "item") {
        if (!Number.isInteger(rec.i) || rec.i > items.length) badLines++;
        else items[rec.i] = rec.v;
      } else if (rec.t === "trunc") {
        if (rec.n < items.length) items.length = rec.n;
      } else if (rec.t === "meta") {
        if (rec.d) meta.delete(rec.k);
        else meta.set(rec.k, rec.v);
      } else if (rec.t !== "header") {
        badLines++;
      }
    }
    out.push({
      id: name.slice(0, -".jsonl".length),
      title: meta.get("title"),
      forkedFrom: meta.get("forkedFrom")?.sessionId,
      header,
      badLines,
      torn,
      nulBytes: raw.filter((b) => b === 0).length,
      tags: items.map((it) => {
        let content = it?.message?.content ?? "";
        // A large text is a blob: read it from the session's blob folder
        if (typeof content?.$blob === "string") {
          const id = name.slice(0, -".jsonl".length);
          try {
            content = fs.readFileSync(
              path.join(folder, id, "blobs", content.$blob),
              "utf8",
            );
          } catch {
            content = "[missing blob]";
          }
        }
        return String(content).replace(/(x+|y+)$/, "");
      }),
    });
  }
  return out;
}

/** MULTIWINDOW_REPORT=1 prints what each scenario left on disk. */
function report(scenario: string, data: unknown): void {
  if (process.env.MULTIWINDOW_REPORT) {
    console.log(`[multi-window] ${scenario}: ${JSON.stringify(data)}`);
  }
}

function summary(logs: LogFile[], prefixes: Record<string, number>) {
  const all = everywhere(logs);
  return {
    sessions: logs.length,
    badLines: all.badLines,
    nulBytes: all.nulBytes,
    lost: Object.fromEntries(
      Object.entries(prefixes).map(([p, n]) => [
        p,
        `${missing(all.tags, p, n).length}/${n}`,
      ]),
    ),
  };
}

/** Every distinct tag in any session, and the damage counters summed. */
function everywhere(logs: LogFile[]) {
  return {
    tags: new Set(logs.flatMap((l) => l.tags)),
    badLines: logs.reduce((n, l) => n + l.badLines, 0),
    nulBytes: logs.reduce((n, l) => n + l.nulBytes, 0),
    headers: logs.every((l) => l.header),
  };
}

function missing(tags: Set<string>, prefix: string, n: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    if (!tags.has(`${prefix}-${i}`)) out.push(`${prefix}-${i}`);
  }
  return out;
}

async function twoWindows(name: string) {
  const dir = freshGlobalDir(name);
  const A = openWindow(dir, "A");
  const B = openWindow(dir, "B");
  await A.call("mode", { log: true });
  await B.call("mode", { log: true });
  return { dir, A, B };
}

describe("one session in two windows", () => {
  it(
    "(1) stale copies taking turns: nothing is lost, the divergent window's turns become a copy",
    async () => {
      const { dir, A, B } = await twoWindows("alternating");
      try {
        await A.call("create", { id: ID, n: 4 });
        await B.call("load", { id: ID });
        await A.call("append", { tag: "A", n: 10, flushEach: true });
        await B.call("append", { tag: "B", n: 2, flushEach: true });
        await A.call("append", { tag: "A2", n: 2, flushEach: true });
        const logs = readLogs(dir);
        report("(1) alternating", summary(logs, { A: 10, B: 2, A2: 2 }));
        const all = everywhere(logs);
        expect(all.badLines).toBe(0);
        expect(missing(all.tags, "seed", 4)).toEqual([]);
        expect(missing(all.tags, "A", 10)).toEqual([]);
        expect(missing(all.tags, "A2", 2)).toEqual([]);
        expect(missing(all.tags, "B", 2)).toEqual([]);
        // The original keeps A's turns in order; B's are in a copy of it
        const original = logs.find((l) => l.id === ID)!;
        expect(original.tags).toEqual([
          ...["seed-0", "seed-1", "seed-2", "seed-3"],
          ...Array.from({ length: 10 }, (_, i) => `A-${i}`),
          "A2-0",
          "A2-1",
        ]);
        const copy = logs.find((l) => l.forkedFrom === ID)!;
        expect(copy.tags).toEqual([
          ...["seed-0", "seed-1", "seed-2", "seed-3"],
          "B-0",
          "B-1",
        ]);
        expect(copy.title).toBe("t (copy)");
        expect((await B.call("diverged")).diverged).toEqual([
          { sessionId: ID, copyId: copy.id },
        ]);
      } finally {
        await A.close();
        await B.close();
      }
    },
    SCENARIO_MS,
  );

  it(
    "(2) both streaming at once: no damaged line, no NUL, every turn of each window kept",
    async () => {
      for (const yieldMs of [0, 3]) {
        const { dir, A, B } = await twoWindows(`streaming-${yieldMs}`);
        try {
          await A.call("create", { id: ID, n: 4 });
          await B.call("load", { id: ID });
          await Promise.all([
            A.call("append", { tag: "A", n: 60, bytes: 200, yieldMs }),
            B.call("append", { tag: "B", n: 60, bytes: 300, yieldMs }),
          ]);
          const logs = readLogs(dir);
          report(
            `(2) streaming yield=${yieldMs}`,
            summary(logs, { A: 60, B: 60 }),
          );
          const all = everywhere(logs);
          expect({ yieldMs, bad: all.badLines, nul: all.nulBytes }).toEqual({
            yieldMs,
            bad: 0,
            nul: 0,
          });
          expect(all.headers).toBe(true);
          expect(missing(all.tags, "A", 60)).toEqual([]);
          expect(missing(all.tags, "B", 60)).toEqual([]);
        } finally {
          await A.close();
          await B.close();
        }
      }
    },
    SCENARIO_MS,
  );

  it(
    "(3) compaction racing an append: no damaged line, every turn kept",
    async () => {
      const { dir, A, B } = await twoWindows("compaction");
      try {
        await A.call("create", { id: ID, n: 4 });
        await B.call("load", { id: ID });
        await Promise.all([
          A.call("replace", { tag: "A", index: 0, n: 80, bytes: 6000 }),
          B.call("append", { tag: "B", n: 40, bytes: 100, yieldMs: 2 }),
        ]);
        const logs = readLogs(dir);
        report("(3) compaction", {
          ...summary(logs, { B: 40 }),
          lastReplaceKept: everywhere(logs).tags.has("A-r79"),
        });
        const all = everywhere(logs);
        expect(all.badLines).toBe(0);
        expect(missing(all.tags, "B", 40)).toEqual([]);
        // A's last version of item 0 is somewhere
        expect(all.tags.has("A-r79")).toBe(true);
      } finally {
        await A.close();
        await B.close();
      }
    },
    SCENARIO_MS,
  );

  it(
    "(3b) compaction of a field-only log racing the other window's turns: one file, all kept",
    async () => {
      const { dir, A, B } = await twoWindows("compaction-fields");
      try {
        await A.call("create", { id: ID, n: 4 });
        await B.call("load", { id: ID });
        const [a, b] = await Promise.all([
          A.call("fields", { tag: "A", n: 80, bytes: 6000, yieldMs: 1 }),
          B.call("append", { tag: "B", n: 40, bytes: 100, yieldMs: 3 }),
        ]);
        const logs = readLogs(dir);
        const compactions = a.stats.compactions + b.stats.compactions;
        report("(3b) compaction, fields", {
          ...summary(logs, { B: 40 }),
          compactions,
        });
        // Field changes are not a divergence: one session holds everything
        expect(logs).toHaveLength(1);
        const all = everywhere(logs);
        expect(all.badLines).toBe(0);
        expect(missing(all.tags, "B", 40)).toEqual([]);
        expect(compactions).toBeGreaterThan(0);
        const text = fs.readFileSync(
          path.join(dir, "sessions", `${ID}.jsonl`),
          "utf8",
        );
        expect(text).toContain('"q79"');
      } finally {
        await A.close();
        await B.close();
      }
    },
    SCENARIO_MS,
  );

  it(
    "(4) a rename in one window survives the other window's next save",
    async () => {
      const { dir, A, B } = await twoWindows("rename");
      try {
        await A.call("create", { id: ID, n: 4, title: "orig" });
        await B.call("load", { id: ID });
        await B.call("rename", { id: ID, title: "Renamed" });
        // A still shows "orig" and saves two turns
        await A.call("append", { tag: "A", n: 2, flushEach: true });
        const logs = readLogs(dir);
        const original = logs.find((l) => l.id === ID)!;
        report("(4) rename", {
          titleInFile: original.title,
          titleInList: JSON.parse(
            fs.readFileSync(
              path.join(dir, "sessions", "sessions.json"),
              "utf8",
            ),
          ).find((e: any) => e.sessionId === ID)?.title,
        });
        expect(original.title).toBe("Renamed");
        expect(missing(new Set(original.tags), "A", 2)).toEqual([]);
        const list = JSON.parse(
          fs.readFileSync(path.join(dir, "sessions", "sessions.json"), "utf8"),
        );
        expect(list.find((e: any) => e.sessionId === ID)?.title).toBe(
          "Renamed",
        );
        // A field change is not a divergence: no copy
        expect(logs).toHaveLength(1);
      } finally {
        await A.close();
        await B.close();
      }
    },
    SCENARIO_MS,
  );

  it(
    "(5) a reader leaves a half-written last line alone",
    async () => {
      const { dir, A, B } = await twoWindows("torn");
      try {
        await A.call("create", { id: ID, n: 4 });
        const file = path.join(dir, "sessions", `${ID}.jsonl`);
        // A in the middle of a write: half a line on disk, no newline yet
        fs.appendFileSync(
          file,
          '{"t":"item","i":4,"v":{"message":{"role":"user","content":"A-in',
        );
        const mid = fs.statSync(file).size;
        const loaded = await B.call("load", { id: ID });
        report("(5) torn line", { before: mid, after: fs.statSync(file).size });
        expect(loaded.len).toBe(4);
        expect(fs.statSync(file).size).toBe(mid);
      } finally {
        await A.close();
        await B.close();
      }
    },
    SCENARIO_MS,
  );

  it(
    "(6) the CLI's save of an IDE session keeps the .jsonl and its blobs",
    async () => {
      const dir = freshGlobalDir("cli");
      const V = openWindow(dir, "vscode");
      const C = openWindow(dir, "cli");
      try {
        await V.call("mode", { log: true });
        await C.call("mode", { log: false });
        await V.call("create", { id: ID, n: 4 });
        // Large: stored as blobs
        await V.call("append", {
          tag: "V",
          n: 2,
          flushEach: true,
          bytes: 20000,
        });
        await C.call("load", { id: ID });
        await C.call("append", { tag: "C", n: 4, flushEach: true });
        const sessions = path.join(dir, "sessions");
        report("(6) CLI save", {
          jsonl: fs.existsSync(path.join(sessions, `${ID}.jsonl`)),
          json: fs.existsSync(path.join(sessions, `${ID}.json`)),
          blobFolder: fs.existsSync(path.join(sessions, ID, "blobs")),
        });
        expect(fs.existsSync(path.join(sessions, `${ID}.jsonl`))).toBe(true);
        expect(fs.existsSync(path.join(sessions, `${ID}.json`))).toBe(false);
        const blobs = () =>
          fs.existsSync(path.join(sessions, ID, "blobs"))
            ? fs.readdirSync(path.join(sessions, ID, "blobs")).length
            : 0;
        expect(blobs()).toBeGreaterThan(0);
        await V.call("append", { tag: "V2", n: 2, flushEach: true });
        const logs = readLogs(dir);
        report("(6) CLI then IDE", summary(logs, { V: 2, C: 4, V2: 2 }));
        const all = everywhere(logs);
        expect(all.badLines).toBe(0);
        expect(missing(all.tags, "V", 2)).toEqual([]);
        expect(missing(all.tags, "C", 4)).toEqual([]);
        expect(missing(all.tags, "V2", 2)).toEqual([]);
        expect(blobs()).toBeGreaterThan(0);
      } finally {
        await V.close();
        await C.close();
      }
    },
    SCENARIO_MS,
  );
});

function runGc(dir: string, role: string, n: number): Promise<any> {
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      [workerFile, "gc", role, String(n)],
      { env: childEnv(dir), timeout: SCENARIO_MS },
      (error, stdout, stderr) => {
        if (error) reject(new Error(`${role}: ${error.message} ${stderr}`));
        else resolve(JSON.parse(stdout));
      },
    );
  });
}

describe("index/globalContext.json shared by several processes", () => {
  it(
    "(7) concurrent changes keep every key, and nothing is deleted",
    async () => {
      const dir = freshGlobalDir("global-context");
      await runGc(dir, "seed", 0);
      const results = await Promise.all([
        runGc(dir, "writerA", 150),
        runGc(dir, "writerB", 150),
        runGc(dir, "reader", 800),
      ]);
      const file = path.join(dir, "index", "globalContext.json");
      let data: any = {};
      try {
        data = JSON.parse(fs.readFileSync(file, "utf8"));
      } catch (error) {
        data = { unreadable: (error as NodeJS.ErrnoException).code ?? "JSON" };
      }
      report("(7) globalContext", {
        keys: Object.keys(data),
        failedDocs: data.failedDocs?.length,
        thrown: results.map((r) => r.thrown),
        warnings: results.map((r) => r.warns),
        errors: results.map((r) => r.firstError),
      });
      expect({
        failedDocs: data.failedDocs?.length,
        indexingPaused: data.indexingPaused,
        writerA: data.selectedModelsByProfileId?.a?.chat,
        writerB: Object.keys(data.shownDeprecatedProviderWarnings ?? {}),
      }).toEqual({
        failedDocs: 500,
        indexingPaused: true,
        writerA: "149",
        writerB: ["b149"],
      });
      expect(results.map((r) => r.thrown)).toEqual([0, 0, 0]);
      // Nothing was found damaged, so nothing was set aside
      expect(
        fs
          .readdirSync(path.dirname(file))
          .filter((n) => n.includes(".corrupt-")),
      ).toEqual([]);
    },
    SCENARIO_MS,
  );
});
