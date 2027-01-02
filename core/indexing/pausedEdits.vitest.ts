import { afterEach, describe, expect, it, vi } from "vitest";

import type { IndexTag } from "..";
import { CodebaseIndexer } from "./CodebaseIndexer";
import {
  fakeConfig,
  fakeConfigHandler,
  MemoryWorkspace,
} from "./test/memoryWorkspace";
import { TestCodebaseIndex } from "./TestCodebaseIndex";
import type { CodebaseIndex, RefreshIndexResults } from "./types";

/** Records every file it was asked to index. */
class RecordingIndex extends TestCodebaseIndex {
  seen: string[] = [];
  onUpdate?: () => void | Promise<void>;

  override async *update(
    tag: IndexTag,
    results: RefreshIndexResults,
    markComplete: any,
    repoName: string | undefined,
  ) {
    this.seen.push(...results.compute.map((c) => c.path));
    await this.onUpdate?.();
    yield* super.update(tag, results, markComplete, repoName);
    yield { progress: 0.5, desc: "recorded", status: "indexing" as const };
  }
}

class TestIndexer extends CodebaseIndexer {
  constructor(
    ws: MemoryWorkspace,
    private readonly index: CodebaseIndex,
    paused = false,
  ) {
    super(fakeConfigHandler(fakeConfig()).handler, ws.ide, undefined, paused);
  }
  protected override async getIndexesToBuild() {
    return [this.index];
  }
}

const indexers: TestIndexer[] = [];

async function setup(paused = false) {
  const ws = new MemoryWorkspace("paused");
  const index = new RecordingIndex();
  const indexer = new TestIndexer(ws, index, paused);
  indexers.push(indexer);
  await indexer.initPromise;
  const indexed = () =>
    index.getIndexedFilesForTags([
      { directory: ws.root, branch: ws.branch, artifactId: index.artifactId },
    ]);
  return { ws, index, indexer, indexed };
}

const eventually = (check: () => unknown) =>
  vi.waitFor(check, { timeout: 3000, interval: 20 });

vi.setConfig({ testTimeout: 20_000 });

afterEach(async () => {
  for (const indexer of indexers.splice(0)) {
    indexer.paused = false;
    await (indexer as any).pausedEditsPromise;
  }
});

describe("edits made while indexing is paused", () => {
  it("are indexed once indexing resumes", async () => {
    const { ws, indexer, indexed } = await setup(true);
    const a = ws.write("a.txt", "one");
    const b = ws.write("b.txt", "two");

    void indexer.refreshCodebaseIndexFiles([a]);
    void indexer.refreshCodebaseIndexFiles([b]);
    await new Promise((r) => setTimeout(r, 50));
    expect(await indexed()).toEqual([]);

    indexer.paused = false;
    await eventually(async () =>
      expect((await indexed()).sort()).toEqual([a, b]),
    );
  });

  it("are indexed once however often the file was saved", async () => {
    const { ws, index, indexer, indexed } = await setup(true);
    const a = ws.write("a.txt", "one");
    const refresh = vi.spyOn(indexer, "refreshFile");
    for (let i = 0; i < 3; i++) {
      void indexer.refreshCodebaseIndexFiles([a]);
    }
    await new Promise((r) => setTimeout(r, 50));
    refresh.mockClear();

    indexer.paused = false;
    await eventually(async () => expect(await indexed()).toEqual([a]));
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(index.seen).toEqual([a]);
  });

  it("are applied after a paused full refresh finishes", async () => {
    const { ws, index, indexer, indexed } = await setup();
    const a = ws.write("a.txt", "one");
    index.onUpdate = () => {
      index.onUpdate = undefined;
      indexer.paused = true;
    };
    const full = indexer.refreshCodebaseIndex([ws.root]);
    await eventually(() =>
      expect(indexer.currentIndexingState.status).toBe("paused"),
    );

    const b = ws.write("b.txt", "created during the pause");
    await indexer.refreshCodebaseIndexFiles([b]);
    indexer.paused = false;
    await full;
    await eventually(async () =>
      expect((await indexed()).sort()).toEqual([a, b]),
    );
  });

  it("include the rest of a batch that was paused midway", async () => {
    const { ws, index, indexer, indexed } = await setup();
    const a = ws.write("a.txt", "one");
    const b = ws.write("b.txt", "two");
    index.onUpdate = () => {
      index.onUpdate = undefined;
      indexer.paused = true;
    };
    const batch = indexer.refreshCodebaseIndexFiles([a, b]);
    await eventually(() =>
      expect(indexer.currentIndexingState.status).toBe("paused"),
    );
    const c = ws.write("c.txt", "three");
    await indexer.refreshCodebaseIndexFiles([c]);

    indexer.paused = false;
    await batch;
    await eventually(async () =>
      expect((await indexed()).sort()).toEqual([a, b, c]),
    );
  });

  it("a file deleted during the pause does not block the others", async () => {
    const { ws, indexer, indexed } = await setup();
    const gone = ws.write("gone.txt", "one");
    await indexer.refreshCodebaseIndex([ws.root]);
    expect(await indexed()).toEqual([gone]);

    indexer.paused = true;
    ws.remove("gone.txt");
    const kept = ws.write("kept.txt", "two");
    void indexer.refreshCodebaseIndexFiles([gone]);
    void indexer.refreshCodebaseIndexFiles([kept]);
    await new Promise((r) => setTimeout(r, 50));

    indexer.paused = false;
    await eventually(async () => expect(await indexed()).toEqual([kept]));
  });
});

describe("edits made while another indexing job runs", () => {
  /** Holds the next update until `release` is called. */
  function hold(index: RecordingIndex) {
    let release!: () => void;
    let reached!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const started = new Promise<void>((r) => (reached = r));
    index.onUpdate = () => {
      index.onUpdate = undefined;
      reached();
      return gate;
    };
    return { started, release };
  }

  it("are applied after a full refresh", async () => {
    const { ws, index, indexer, indexed } = await setup();
    const a = ws.write("a.txt", "one");
    const { started, release } = hold(index);
    const full = indexer.refreshCodebaseIndex([ws.root]);
    await started;

    ws.write("a.txt", "edited during the refresh");
    const b = ws.write("b.txt", "created during the refresh");
    await indexer.refreshCodebaseIndexFiles([a]);
    await indexer.refreshCodebaseIndexFiles([b]);
    release();
    await full;

    await eventually(() => expect(index.seen).toEqual([a, a, b]));
    await eventually(async () => expect(await indexed()).toContain(b));
  });

  it("are applied after another batch of files, once each", async () => {
    const { ws, index, indexer, indexed } = await setup();
    const a = ws.write("a.txt", "one");
    const { started, release } = hold(index);
    const batch = indexer.refreshCodebaseIndexFiles([a]);
    await started;

    const b = ws.write("b.txt", "two");
    await indexer.refreshCodebaseIndexFiles([b]);
    await indexer.refreshCodebaseIndexFiles([b]);
    release();
    await batch;

    await eventually(async () =>
      expect((await indexed()).sort()).toEqual([a, b]),
    );
    expect(index.seen).toEqual([a, b]);
  });

  it("wait for the refresh that replaced a cancelled one", async () => {
    const { ws, index, indexer, indexed } = await setup();
    const a = ws.write("a.txt", "one");
    const { started, release } = hold(index);
    const first = indexer.refreshCodebaseIndex([ws.root]);
    await started;
    const second = indexer.refreshCodebaseIndex([ws.root]);
    const b = ws.write("b.txt", "two");
    await indexer.refreshCodebaseIndexFiles([b]);
    release();
    await Promise.all([first, second]);

    await eventually(async () =>
      expect((await indexed()).sort()).toEqual([a, b]),
    );
  });
});
