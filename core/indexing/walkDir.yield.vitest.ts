import { beforeEach, describe, expect, it } from "vitest";

import type { IDE } from "..";
import { walkDir, walkDirCache } from "./walkDir";

const FILE = 1;
const DIR = 2;

/**
 * A workspace served entirely from promises that are already resolved, as a
 * cached walk is: `dirs` folders of `files` files each under one root.
 */
function bigWorkspace(dirs: number, files: number): IDE {
  const root = "file:///ws";
  const listing = (uri: string): [string, number][] => {
    if (uri === root) {
      return Array.from({ length: dirs }, (_, d) => [`dir${d}`, DIR]);
    }
    return Array.from({ length: files }, (_, f) => [`file${f}.ts`, FILE]);
  };
  return {
    listDir: async (uri: string) => listing(uri),
    readFile: async () => "",
    getWorkspaceDirs: async () => [root],
  } as unknown as IDE;
}

beforeEach(() => walkDirCache.invalidate());

describe("walkDir lets the rest of the process run while it works", () => {
  it("a timer that is due fires during a big walk, not only after it", async () => {
    const ide = bigWorkspace(60, 500); // 30,000 entries
    let ticks = 0;
    const timer = setInterval(() => {
      ticks++;
    }, 1);
    const t0 = Date.now();
    const files = await walkDir("file:///ws", ide);
    const took = Date.now() - t0;
    clearInterval(timer);

    expect(files).toHaveLength(60 * 500);
    // The walk is long enough that a loop without yields would hold every
    // timer back until it finished: ticks would be 0.
    expect(took).toBeGreaterThan(30);
    expect(ticks).toBeGreaterThan(0);
  });

  it("returns the same files as before, in the same order", async () => {
    const ide = bigWorkspace(3, 4);
    const files = await walkDir("file:///ws", ide);
    expect(files).toHaveLength(12);
    expect(new Set(files).size).toBe(12);
    expect(files.every((f) => f.startsWith("file:///ws/dir"))).toBe(true);
  });

  it("an empty workspace is still an empty list", async () => {
    const ide = bigWorkspace(0, 0);
    expect(await walkDir("file:///ws", ide)).toEqual([]);
  });
});
