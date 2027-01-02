import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { lock, unlock } = vi.hoisted(() => ({
  lock: vi.fn(async () => {}),
  unlock: vi.fn(async () => {}),
}));

vi.mock("../llm/index.js", () => ({
  LLMError: class LLMError extends Error {},
}));
vi.mock("../continueServer/stubs/client.js", () => ({
  ContinueServerClient: class {},
}));
vi.mock("../config/ConfigHandler.js", () => ({
  ConfigHandler: class {},
}));
vi.mock("../util/Logger.js", () => ({
  Logger: { error() {}, debug() {} },
}));
vi.mock("../util/paths.js", () => ({
  getIndexSqlitePath: () => "/tmp/index.sqlite",
  getLanceDbPath: () => "/tmp/lancedb",
}));
vi.mock("./LanceDbIndex.js", () => ({ LanceDbIndex: class {} }));
vi.mock("./chunk/ChunkCodebaseIndex.js", () => ({
  ChunkCodebaseIndex: class {},
}));
vi.mock("./CodeSnippetsIndex.js", () => ({
  CodeSnippetsCodebaseIndex: class {},
}));
vi.mock("./FullTextSearchCodebaseIndex.js", () => ({
  FullTextSearchCodebaseIndex: class {
    static artifactId = "fts";
  },
}));
vi.mock("./docs/DocsService.js", () => ({
  embedModelsAreEqual: () => true,
}));
vi.mock("./walkDir.js", () => ({
  walkDirAsync: async function* () {},
}));
vi.mock("./refreshIndex.js", () => ({
  IndexLock: {
    isLocked: vi.fn(async () => undefined),
    lock,
    unlock,
    updateTimestamp: vi.fn(async () => {}),
  },
  getComputeDeleteAddRemove: vi.fn(),
}));

import { CodebaseIndexer } from "./CodebaseIndexer.js";
import { IndexLock } from "./refreshIndex.js";

class FlakyIndexer extends CodebaseIndexer {
  async *refreshDirs(): AsyncGenerator<never> {
    throw new Error("index failed");
  }

  override async handleIndexingError(): Promise<void> {
    throw new Error("report failed");
  }
}

describe("refreshCodebaseIndex lock", () => {
  beforeEach(() => {
    lock.mockClear();
    unlock.mockClear();
  });

  it("unlocks when reporting the indexing error also throws", async () => {
    const indexer = new FlakyIndexer(
      {
        loadConfig: async () => ({ config: undefined }),
        onConfigUpdate: () => {},
      } as any,
      {} as any,
    );
    await indexer.initPromise;

    await indexer.refreshCodebaseIndex(["/tmp/workspace"]);

    expect(lock).toHaveBeenCalledTimes(1);
    expect(unlock).toHaveBeenCalledTimes(1);
  });
});

describe("refreshCodebaseIndex without a usable index database", () => {
  const folderProvider = {
    description: { title: "folder", dependsOnIndexing: ["chunk"] },
  };
  const configWith = (contextProviders: unknown[]) => ({
    contextProviders,
    tools: [],
    selectedModelByRole: { embed: null },
  });

  async function indexerFor(config: unknown) {
    const indexer = new CodebaseIndexer(
      {
        loadConfig: async () => ({ config }),
        onConfigUpdate: () => {},
      } as any,
      {
        getIdeSettings: async () => ({ pauseCodebaseIndexOnStart: false }),
        getWorkspaceDirs: async () => ["/tmp/workspace"],
      } as any,
    );
    await indexer.initPromise;
    return indexer;
  }

  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "debug").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("reports the failure from the refresh started at startup", async () => {
    vi.mocked(IndexLock.isLocked).mockRejectedValueOnce(
      new Error("no such table: indexing_lock"),
    );
    const indexer = await indexerFor(configWith([folderProvider]));

    await expect(indexer.refreshPromise).resolves.toBeUndefined();
    expect(indexer.currentIndexingState).toMatchObject({
      status: "failed",
      desc: "no such table: indexing_lock",
    });

    // The failed refresh does not leave the indexer marked busy
    await indexer.refreshCodebaseIndexFiles([]);
    expect(indexer.currentIndexingState.status).toBe("done");
  });

  it("reports a lock that cannot be taken", async () => {
    const indexer = await indexerFor(configWith([folderProvider]));
    await indexer.refreshPromise;
    lock.mockRejectedValueOnce(new Error("database is locked"));

    await indexer.refreshCodebaseIndex(["/tmp/workspace"]);
    expect(indexer.currentIndexingState).toMatchObject({
      status: "failed",
      desc: "database is locked",
    });
  });

  it("stays quiet when nothing is configured to be indexed", async () => {
    const indexer = await indexerFor(configWith([]));
    vi.mocked(IndexLock.isLocked).mockRejectedValueOnce(
      new Error("SQLite unavailable"),
    );

    await indexer.refreshCodebaseIndex(["/tmp/workspace"]);
    expect(indexer.currentIndexingState.status).toBe("loading");
  });
});
