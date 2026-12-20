import { readFileSync } from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";

import { coalesceRuns } from "./coalesceRuns";

describe("coalesceRuns", () => {
  it("folds a burst into one run after the one in flight", async () => {
    const finishers: Array<() => void> = [];
    const request = coalesceRuns(
      () => new Promise<void>((resolve) => finishers.push(resolve)),
    );
    for (let i = 0; i < 20; i++) request();
    expect(finishers).toHaveLength(1);
    finishers[0]();
    await new Promise((r) => setTimeout(r, 0));
    expect(finishers).toHaveLength(2);
    finishers[1]();
    await new Promise((r) => setTimeout(r, 0));
    expect(finishers).toHaveLength(2);
    request();
    expect(finishers).toHaveLength(3);
  });

  it("a run that fails does not stop the next", async () => {
    let runs = 0;
    const request = coalesceRuns(async () => {
      runs++;
      throw new Error("bad yaml");
    });
    request();
    await new Promise((r) => setTimeout(r, 0));
    request();
    await new Promise((r) => setTimeout(r, 0));
    expect(runs).toBe(2);
  });
});

describe("core.ts reloads for MCP changes through coalesceRuns", () => {
  it("one reload at a time, and checks do not wait for it", () => {
    const source = readFileSync(
      path.resolve(__dirname, "..", "core.ts"),
      "utf8",
    );
    const start = source.indexOf("onConnectionsRefreshed = ");
    expect(start).toBeGreaterThan(-1);
    const body = source.slice(start - 600, start + 400);
    expect(body).toContain("coalesceRuns(");
    expect(body).toContain("toolCheckGraceMs: 0");
  });
});
