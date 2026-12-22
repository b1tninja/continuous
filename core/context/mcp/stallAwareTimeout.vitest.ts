import { describe, expect, it } from "vitest";

import {
  STALL_MAX_EXTENSIONS,
  STALL_MIN_MS,
  stallAwareTimeout,
} from "./stallAwareTimeout";

/** A clock and a timer queue the test drives by hand */
function rig() {
  let clock = 0;
  let pending: { at: number; fn: () => void; id: number } | undefined;
  let nextId = 1;
  const armed: number[] = [];
  return {
    armed,
    now: () => clock,
    setTimer: (fn: () => void, ms: number) => {
      armed.push(ms);
      pending = { at: clock + ms, fn, id: nextId++ };
      return pending.id;
    },
    clearTimer: (handle: unknown) => {
      if (pending && pending.id === handle) pending = undefined;
    },
    /** The process runs again at `t`: the due timer fires then */
    fireAt(t: number) {
      clock = t;
      const p = pending;
      pending = undefined;
      p?.fn();
    },
    hasTimer: () => pending !== undefined,
    due: () => pending?.at,
  };
}

describe("stallAwareTimeout", () => {
  it("expires exactly on time when nothing held the process up", () => {
    const r = rig();
    const expired: number[] = [];
    stallAwareTimeout({
      ...r,
      ms: 20_000,
      onExpire: (i) => expired.push(i.stalledMs),
    });
    r.fireAt(20_000);
    expect(expired).toEqual([0]);
    expect(r.armed).toEqual([20_000]);
  });

  it("a timer a little late is still just a timeout", () => {
    const r = rig();
    const expired: number[] = [];
    stallAwareTimeout({
      ...r,
      ms: 20_000,
      onExpire: (i) => expired.push(i.stalledMs),
    });
    r.fireAt(20_000 + STALL_MIN_MS - 1);
    expect(expired).toHaveLength(1);
    expect(r.armed).toEqual([20_000]);
  });

  it("gives back the time the process was held up, once it can listen", () => {
    const r = rig();
    const expired: number[] = [];
    const stalls: number[] = [];
    stallAwareTimeout({
      ...r,
      ms: 20_000,
      onExpire: (i) => expired.push(i.stalledMs),
      onStall: (i) => stalls.push(i.lateMs),
    });
    // blocked from the start: the timer due at 20 s fires at 45 s
    r.fireAt(45_000);
    expect(expired).toEqual([]);
    expect(stalls).toEqual([25_000]);
    expect(r.armed).toEqual([20_000, 25_000]);
    expect(r.due()).toBe(70_000);
    // the server stayed silent now that nothing blocked: it expires, on time
    r.fireAt(70_000);
    expect(expired).toEqual([25_000]);
  });

  it("is lengthened a bounded number of times, then expires and says how long it stalled", () => {
    const r = rig();
    const expired: number[] = [];
    stallAwareTimeout({
      ...r,
      ms: 1_000,
      onExpire: (i) => expired.push(i.stalledMs),
    });
    let t = 0;
    for (let n = 0; n < STALL_MAX_EXTENSIONS; n++) {
      t = (r.due() ?? 0) + 5_000; // each time it fires 5 s after it was due
      const before = r.armed.length;
      r.fireAt(t);
      expect(r.armed.length).toBe(before + 1);
      expect(expired).toEqual([]);
    }
    t = (r.due() ?? 0) + 5_000;
    r.fireAt(t);
    expect(expired).toEqual([5_000 * (STALL_MAX_EXTENSIONS + 1)]);
    expect(r.hasTimer()).toBe(false);
  });

  it("cancel stops it, and a fire that was already queued does nothing", () => {
    const r = rig();
    const expired: number[] = [];
    const t = stallAwareTimeout({
      ...r,
      ms: 20_000,
      onExpire: (i) => expired.push(i.stalledMs),
    });
    t.cancel();
    expect(r.hasTimer()).toBe(false);
    r.fireAt(60_000);
    expect(expired).toEqual([]);
  });

  it("cancel during a lengthened wait stops that too", () => {
    const r = rig();
    const expired: number[] = [];
    const t = stallAwareTimeout({
      ...r,
      ms: 20_000,
      onExpire: (i) => expired.push(i.stalledMs),
    });
    r.fireAt(40_000);
    expect(r.hasTimer()).toBe(true);
    t.cancel();
    r.fireAt(90_000);
    expect(expired).toEqual([]);
  });

  it("reports the stall so far", () => {
    const r = rig();
    const t = stallAwareTimeout({ ...r, ms: 20_000, onExpire: () => {} });
    expect(t.stalledMs()).toBe(0);
    r.fireAt(23_000);
    expect(t.stalledMs()).toBe(3_000);
  });

  it("a timer that fires early (clock moved back) is not a stall", () => {
    const r = rig();
    const expired: number[] = [];
    stallAwareTimeout({
      ...r,
      ms: 20_000,
      onExpire: (i) => expired.push(i.stalledMs),
    });
    r.fireAt(19_000);
    expect(expired).toEqual([0]);
  });
});
