import { describe, expect, it } from "vitest";

import {
  BASE_NOTCHES,
  contextNotches,
  formatNotch,
  nearestNotchIndex,
} from "./contextNotches";

describe("contextNotches", () => {
  it("is the base sizes with nothing else known", () => {
    expect(contextNotches({})).toEqual([...BASE_NOTCHES]);
  });
  it("adds the published window and the current value", () => {
    const n = contextNotches({ published: 163_840, current: 100_000 });
    expect(n).toContain(163_840);
    expect(n).toContain(100_000);
  });
  it("is ascending and has no repeats", () => {
    const n = contextNotches({ published: 200_000, current: 200_000 });
    expect(n).toEqual([...n].sort((a, b) => a - b));
    expect(new Set(n).size).toBe(n.length);
  });
  it("replaces a base notch within 3% with the model's own number", () => {
    const n = contextNotches({ published: 128_000 });
    expect(n).toContain(128_000);
    expect(n).not.toContain(131_072);
  });
  it("keeps a base notch that is not that close", () => {
    expect(contextNotches({ published: 1_050_000 })).toContain(1_000_000);
  });
  it("reaches past the largest base size for a larger window", () => {
    const n = contextNotches({ published: 10_000_000 });
    expect(n.at(-1)).toBe(10_000_000);
  });
  it("ignores values that are not whole positive numbers", () => {
    expect(contextNotches({ published: 0, current: -5 })).toEqual([
      ...BASE_NOTCHES,
    ]);
    expect(contextNotches({ published: 1.5 })).toEqual([...BASE_NOTCHES]);
    expect(contextNotches({ published: NaN })).toEqual([...BASE_NOTCHES]);
  });
});

describe("nearestNotchIndex", () => {
  const n = [8_192, 32_768, 131_072];
  it("finds an exact notch", () => {
    expect(nearestNotchIndex(n, 32_768)).toBe(1);
  });
  it("finds the closest", () => {
    expect(nearestNotchIndex(n, 25_000)).toBe(1);
    expect(nearestNotchIndex(n, 20_000)).toBe(0);
    expect(nearestNotchIndex(n, 100)).toBe(0);
    expect(nearestNotchIndex(n, 10_000_000)).toBe(2);
  });
  it("goes to the smaller on a tie", () => {
    expect(nearestNotchIndex([100, 200], 150)).toBe(0);
  });
  it("is 0 for no notches", () => {
    expect(nearestNotchIndex([], 5)).toBe(0);
  });
});

describe("formatNotch", () => {
  it("writes binary sizes the way models name them", () => {
    expect(formatNotch(4_096)).toBe("4K");
    expect(formatNotch(32_768)).toBe("32K");
    expect(formatNotch(131_072)).toBe("128K");
  });
  it("writes decimal sizes as they are", () => {
    expect(formatNotch(200_000)).toBe("200K");
    expect(formatNotch(128_000)).toBe("128K");
    expect(formatNotch(163_840)).toBe("163.8K");
    expect(formatNotch(196_000)).toBe("196K");
  });
  it("writes millions", () => {
    expect(formatNotch(1_000_000)).toBe("1M");
    expect(formatNotch(1_050_000)).toBe("1.05M");
    expect(formatNotch(2_000_000)).toBe("2M");
  });
  it("leaves small numbers whole", () => {
    expect(formatNotch(512)).toBe("512");
  });
});
