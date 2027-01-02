import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";

import type { IContinueServerClient } from "../continueServer/interface";
import { ChunkCodebaseIndex } from "./chunk/ChunkCodebaseIndex";
import { FullTextSearchCodebaseIndex } from "./FullTextSearchCodebaseIndex";
import { MemoryWorkspace } from "./test/memoryWorkspace";

const fts = new FullTextSearchCodebaseIndex();

async function indexAll(ws: MemoryWorkspace) {
  await ws.index(
    new ChunkCodebaseIndex(
      (uri) => ws.ide.readFile(uri),
      { connected: false } as IContinueServerClient,
      500,
    ),
    fts,
  );
}

async function search(ws: MemoryWorkspace, directory?: string, n = 20) {
  const chunks = await fts.retrieve({
    tags: [{ directory: ws.root, branch: ws.branch }],
    text: '"marmalade"',
    n,
    directory,
    bm25Threshold: Infinity,
  });
  return chunks.map((c) => c.filepath.slice(ws.root.length + 1)).sort();
}

describe("full text search inside one directory", () => {
  const ws = new MemoryWorkspace("fts");

  beforeAll(async () => {
    // The strongest matches lie outside the directory searched
    for (let i = 0; i < 5; i++) {
      ws.write(`other/strong${i}.txt`, "marmalade marmalade marmalade");
    }
    ws.write("my_app/weak.txt", `marmalade ${"padding words ".repeat(20)}`);
    ws.write("my_app/deep/inner.txt", "a jar of marmalade");
    ws.write("myXapp/wildcard.txt", "marmalade");
    ws.write("my_app2/sibling.txt", "marmalade");
    await indexAll(ws);
  });

  it("returns matches from everywhere without a directory", async () => {
    expect(await search(ws)).toHaveLength(9);
  });

  it("returns only matches below the directory", async () => {
    expect(await search(ws, ws.uri("my_app"))).toEqual([
      "my_app/deep/inner.txt",
      "my_app/weak.txt",
    ]);
    expect(await search(ws, `${ws.uri("my_app")}/`)).toHaveLength(2);
  });

  it("applies the directory before the result limit", async () => {
    const [best] = await search(ws, ws.uri("my_app"), 1);
    expect(best).toMatch(/^my_app\//);
  });

  it("returns nothing for a directory without matches", async () => {
    expect(await search(ws, ws.uri("missing"))).toEqual([]);
  });

  it("matches a Windows folder spelled with another drive letter form", async () => {
    const id = randomUUID().slice(0, 8);
    const win = new MemoryWorkspace("win", `file:///c%3A/proj-${id}`);
    win.write("src/a.txt", "marmalade");
    win.write("lib/b.txt", "marmalade");
    await indexAll(win);
    expect(await search(win, `file:///C:/proj-${id}/src`)).toEqual([
      "src/a.txt",
    ]);
  });
});
