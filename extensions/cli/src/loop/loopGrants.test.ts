import type { LoopState } from "core/index.js";
import { describe, expect, it } from "vitest";

import { consumedGrants, withoutGrants } from "./loopGrants.js";

const loopWith = (grants: string[]) => ({ grants }) as unknown as LoopState;

describe("grants a worker spent", () => {
  it("reports the grants the worker's loop lost", () => {
    expect(consumedGrants(["a", "b", "c"], ["b"])).toEqual(["a", "c"]);
  });

  it("reports nothing when the worker kept them all", () => {
    expect(consumedGrants(["a"], ["a", "x"])).toEqual([]);
  });

  it("reports every grant when the worker has no loop left", () => {
    expect(consumedGrants(["a", "b"], undefined)).toEqual(["a", "b"]);
  });

  it("removes exactly those from the parent and keeps the rest", () => {
    const loop = loopWith(["a", "b", "c"]);
    expect(withoutGrants(loop, ["a", "c", "zzz"]).grants).toEqual(["b"]);
  });

  it("leaves the loop as it is when nothing was spent", () => {
    const loop = loopWith(["a"]);
    expect(withoutGrants(loop, [])).toBe(loop);
    expect(withoutGrants(loop, undefined)).toBe(loop);
    expect(withoutGrants(loop, ["other"])).toBe(loop);
  });

  it("a second worker no longer gets a grant the first spent", () => {
    const parent = loopWith(["write-a"]);
    const afterFirst = withoutGrants(parent, consumedGrants(parent.grants, []));
    expect(afterFirst.grants).toEqual([]);
  });
});
