import { describe, expect, it } from "vitest";

import type { IndexingProgressUpdate } from "..";
import { CodebaseIndexer } from "./CodebaseIndexer";
import { MAX_INDEXED_FILE_BYTES, SkippedLargeFiles } from "./largeFiles";
import {
  fakeConfig,
  fakeConfigHandler,
  MemoryWorkspace,
} from "./test/memoryWorkspace";
import { TestCodebaseIndex } from "./TestCodebaseIndex";

class TestIndexer extends CodebaseIndexer {
  protected override async getIndexesToBuild() {
    return [new TestCodebaseIndex()];
  }
}

function setup() {
  const ws = new MemoryWorkspace("large");
  const sizes = new Map<string, number>();
  const realStats = ws.ide.getFileStats;
  ws.ide.getFileStats = async (uris) => {
    const stats = await realStats(uris);
    for (const uri of uris) {
      stats[uri].size = sizes.get(uri) ?? stats[uri].size;
    }
    return stats;
  };
  const indexer = new TestIndexer(
    fakeConfigHandler(fakeConfig()).handler,
    ws.ide,
  );
  const refresh = async () => {
    let last: IndexingProgressUpdate | undefined;
    for await (const update of indexer.refreshDirs(
      [ws.root],
      new AbortController().signal,
    )) {
      last = update;
    }
    return last!;
  };
  const large = (name: string) => {
    const uri = ws.write(name, "pretend this is big");
    sizes.set(uri, MAX_INDEXED_FILE_BYTES + 1);
    return uri;
  };
  return { ws, sizes, indexer, refresh, large };
}

describe("files over 5 MB", () => {
  it("are counted in the final indexing status", async () => {
    const { ws, indexer, refresh, large } = setup();
    await indexer.initPromise;
    ws.write("small.txt", "small");
    large("a.txt");
    large("b.txt");
    const status = await refresh();
    expect(status.status).toBe("done");
    expect(status.skippedLargeFiles).toBe(2);
    expect(status.desc).toBe("Indexing Complete (skipped 2 files over 5 MB)");
  });

  it("are not mentioned when there are none", async () => {
    const { ws, sizes, refresh } = setup();
    sizes.set(ws.write("edge.txt", "at the limit"), MAX_INDEXED_FILE_BYTES);
    const status = await refresh();
    expect(status.desc).toBe("Indexing Complete");
    expect(status.skippedLargeFiles).toBeUndefined();
  });

  it("stay counted after another file is saved, and go once removed", async () => {
    const { ws, indexer, refresh, large } = setup();
    const small = ws.write("small.txt", "small");
    large("a.txt");
    await refresh();

    ws.write("small.txt", "changed");
    await indexer.refreshCodebaseIndexFiles([small]);
    expect(indexer.currentIndexingState.desc).toBe(
      "Indexing Complete (skipped 1 file over 5 MB)",
    );

    ws.remove("a.txt");
    expect((await refresh()).skippedLargeFiles).toBeUndefined();
  });

  it("are forgotten for one folder only when that folder is refreshed", () => {
    const skipped = new SkippedLargeFiles();
    const big = { size: MAX_INDEXED_FILE_BYTES + 1, lastModified: 0 };
    skipped.recordDirectory("file:///one", { "file:///one/a": big });
    skipped.recordDirectory("file:///two", { "file:///two/a": big });
    skipped.recordDirectory("file:///one", {});
    expect(
      skipped.annotate({ status: "done", progress: 1, desc: "x" })
        .skippedLargeFiles,
    ).toBe(1);
  });
});
