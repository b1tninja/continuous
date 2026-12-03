import { describe, expect, test } from "vitest";
import type { TaskPlan } from "../index.js";
import {
  itemsToNoteDirty,
  LOOP_DIRTY_LIMIT,
  parsePorcelainPaths,
  recordDirty,
  recordDirtyForDue,
  setLoopCleanState,
} from "./loopCleanState.js";
import {
  createLoop,
  finishItemRun,
  loopPlanBlock,
  startItemRun,
} from "./loopMode.js";

/*
 * The clean-state note: the files an item left uncommitted are recorded on it
 * and shown in the plan block the next item sees. Off unless cleanState is on.
 */

const T0 = new Date("2026-11-10T10:00:00Z");

const plan: TaskPlan = {
  items: [
    { id: "1", text: "First", status: "pending" },
    { id: "2", text: "Second", status: "pending" },
  ],
  updatedAt: T0.toISOString(),
};

const doneFirst = (cleanState?: boolean) =>
  finishItemRun(
    startItemRun(
      createLoop(plan, { now: T0, sessionTokens: 0, cleanState }),
      "1",
      0,
      T0,
    ),
    { outcome: "done", summary: "did it" },
    {},
  );

describe("parsePorcelainPaths", () => {
  test("reads modified, added, untracked and renamed entries", () => {
    const out = [
      " M src/a.ts",
      "A  src/b.ts",
      "?? notes.md",
      "R  old.ts -> new.ts",
      "MM src/a.ts",
    ].join("\n");
    expect(parsePorcelainPaths(out)).toEqual([
      "src/a.ts",
      "src/b.ts",
      "notes.md",
      "new.ts",
    ]);
  });

  test("unquotes a path git quoted, and skips malformed lines", () => {
    const out = ' M "dir/a b.ts"\n?? "caf\\303\\251.txt"\nxx\n\n';
    expect(parsePorcelainPaths(out)).toEqual(["dir/a b.ts", "café.txt"]);
  });

  test("an empty status is no paths", () => {
    expect(parsePorcelainPaths("")).toEqual([]);
  });
});

describe("cleanState", () => {
  test("is off by default: nothing is due to be noted", () => {
    expect(createLoop(plan, { now: T0, sessionTokens: 0 }).cleanState).toBe(
      undefined,
    );
    expect(itemsToNoteDirty(doneFirst())).toEqual([]);
  });

  test("a finished item is due once, and not after it is noted", () => {
    const loop = doneFirst(true);
    expect(itemsToNoteDirty(loop)).toEqual(["1"]);
    const noted = recordDirty(loop, "1", []);
    expect(itemsToNoteDirty(noted)).toEqual([]);
    expect(noted.items.find((i) => i.id === "1")?.dirty).toEqual([]);
  });

  test("recordDirtyForDue notes every due item and no other", () => {
    const loop = recordDirtyForDue(doneFirst(true), ["a.ts"]);
    expect(loop.items.find((i) => i.id === "1")?.dirty).toEqual(["a.ts"]);
    expect(loop.items.find((i) => i.id === "2")?.dirty).toBeUndefined();
  });

  test("records at most 20 paths", () => {
    const many = Array.from({ length: 30 }, (_, i) => `f${i}.ts`);
    const loop = recordDirty(doneFirst(true), "1", many);
    const dirty = loop.items.find((i) => i.id === "1")?.dirty;
    expect(dirty).toHaveLength(LOOP_DIRTY_LIMIT);
    expect(dirty?.[0]).toBe("f0.ts");
  });

  test("the plan block lists what a done item left, and nothing when clean", () => {
    const loop = recordDirty(doneFirst(true), "1", ["src/a.ts", "b.md"]);
    expect(loopPlanBlock({ loop, plan })).toContain(
      "left uncommitted: src/a.ts, b.md",
    );
    const clean = recordDirty(doneFirst(true), "1", []);
    expect(loopPlanBlock({ loop: clean, plan })).not.toContain("uncommitted");
  });

  test("running the item again clears its note, so it is noted afresh", () => {
    const noted = recordDirty(doneFirst(true), "1", ["a.ts"]);
    const again = startItemRun(noted, "1", 0, T0);
    expect(again.items.find((i) => i.id === "1")?.dirty).toBeUndefined();
  });

  test("setLoopCleanState turns it on and off", () => {
    const on = setLoopCleanState(doneFirst(), true);
    expect(on.cleanState).toBe(true);
    expect("cleanState" in setLoopCleanState(on, false)).toBe(false);
  });
});
