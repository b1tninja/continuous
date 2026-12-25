import { describe, expect, it } from "vitest";

import {
  createYielder,
  DEFAULT_YIELD_BUDGET_MS,
  yieldToEventLoop,
} from "./yieldToEventLoop";

/** A clock the test moves, and a yield it can count */
function rig() {
  let t = 1_000;
  let yields = 0;
  return {
    now: () => t,
    advance: (ms: number) => {
      t += ms;
    },
    yieldNow: async () => {
      yields++;
    },
    yields: () => yields,
  };
}

describe("createYielder", () => {
  it("is free while the budget lasts", async () => {
    const r = rig();
    const maybeYield = createYielder(8, r.now, r.yieldNow);
    for (let i = 0; i < 100; i++) {
      r.advance(0);
      await maybeYield();
    }
    r.advance(7);
    await maybeYield();
    expect(r.yields()).toBe(0);
  });

  it("lets go once the budget is used, exactly at the budget", async () => {
    const r = rig();
    const maybeYield = createYielder(8, r.now, r.yieldNow);
    r.advance(8);
    await maybeYield();
    expect(r.yields()).toBe(1);
  });

  it("starts a new budget after it lets go", async () => {
    const r = rig();
    const maybeYield = createYielder(8, r.now, r.yieldNow);
    r.advance(10);
    await maybeYield(); // lets go
    r.advance(3);
    await maybeYield(); // 3 ms into the new budget
    expect(r.yields()).toBe(1);
    r.advance(5);
    await maybeYield(); // 8 ms
    expect(r.yields()).toBe(2);
  });

  it("measures from when it was made, not from the epoch", async () => {
    const r = rig();
    r.advance(1_000_000);
    const maybeYield = createYielder(8, r.now, r.yieldNow);
    await maybeYield();
    expect(r.yields()).toBe(0);
  });

  it("a budget of 0 lets go every time", async () => {
    const r = rig();
    const maybeYield = createYielder(0, r.now, r.yieldNow);
    await maybeYield();
    await maybeYield();
    expect(r.yields()).toBe(2);
  });

  it("has a default budget small enough that a frame is not lost", () => {
    expect(DEFAULT_YIELD_BUDGET_MS).toBeLessThanOrEqual(16);
    expect(DEFAULT_YIELD_BUDGET_MS).toBeGreaterThan(0);
  });
});

describe("yieldToEventLoop", () => {
  it("runs a timer that was already due, which a promise alone never does", async () => {
    let fired = false;
    setTimeout(() => {
      fired = true;
    }, 0);
    // microtasks only: the timer cannot have run
    for (let i = 0; i < 1_000; i++) await Promise.resolve();
    expect(fired).toBe(false);
    await yieldToEventLoop();
    // one turn of the loop is enough for a timer of 0 ms to be due
    await new Promise((r) => setTimeout(r, 5));
    expect(fired).toBe(true);
  });
});
