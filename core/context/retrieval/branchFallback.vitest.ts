// Loaded first: the pipelines and the tools import each other
import "../../tools/callTool";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { BranchAndDir, ContextProviderExtras } from "../..";
import type { IContinueServerClient } from "../../continueServer/interface";
import { ChunkCodebaseIndex } from "../../indexing/chunk/ChunkCodebaseIndex";
import { FullTextSearchCodebaseIndex } from "../../indexing/FullTextSearchCodebaseIndex";
import {
  addFiller,
  fakeConfig,
  fakeLlm,
  MemoryWorkspace,
} from "../../indexing/test/memoryWorkspace";
import NoRerankerRetrievalPipeline from "./pipelines/NoRerankerRetrievalPipeline";
import { retrieveContextItemsFromEmbeddings } from "./retrieval";

async function indexedWorkspace(branch: string) {
  const ws = new MemoryWorkspace("branch");
  ws.branch = branch;
  addFiller(ws);
  ws.write(
    "auth.txt",
    "Authentication middleware validates credentials before dispatch.",
  );
  await ws.index(
    new ChunkCodebaseIndex(
      (uri) => ws.ide.readFile(uri),
      { connected: false } as IContinueServerClient,
      500,
    ),
    new FullTextSearchCodebaseIndex(),
  );
  return ws;
}

async function retrieve(ws: MemoryWorkspace) {
  const run = vi.spyOn(NoRerankerRetrievalPipeline.prototype, "run");
  run.mockClear();
  const items = await retrieveContextItemsFromEmbeddings(
    {
      config: fakeConfig(),
      fullInput: "authentication middleware",
      embeddingsProvider: null,
      reranker: null,
      llm: fakeLlm(),
      ide: ws.ide,
      selectedCode: [],
      fetch: fetch as never,
      isInAgentMode: false,
    } as ContextProviderExtras,
    undefined,
    undefined,
  );
  const tags: BranchAndDir[] = run.mock.calls[0][0].tags;
  return { tags, files: items.flatMap((i) => (i.uri ? [i.uri.value] : [])) };
}

const never = () => new Promise<string>(() => {});

describe("branch lookup for retrieval", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("uses the branch the editor reports", async () => {
    const ws = await indexedWorkspace("release");
    const { tags, files } = await retrieve(ws);
    expect(tags).toEqual([{ directory: ws.root, branch: "release" }]);
    expect(files).toContain(ws.uri("auth.txt"));
  });

  it("falls back to the last known branch when the lookup is slow", async () => {
    const ws = await indexedWorkspace("release");
    await retrieve(ws);
    ws.ide.getBranch = never;
    const { tags, files } = await retrieve(ws);
    expect(tags).toEqual([{ directory: ws.root, branch: "release" }]);
    expect(files).toContain(ws.uri("auth.txt"));
  });

  it("falls back to the indexed branch when none was seen yet", async () => {
    const ws = await indexedWorkspace("trunk");
    ws.ide.getBranch = never;
    const { tags, files } = await retrieve(ws);
    expect(tags).toEqual([{ directory: ws.root, branch: "trunk" }]);
    expect(files).toContain(ws.uri("auth.txt"));
  });

  it("never invents the branch NONE for a folder nothing is known about", async () => {
    const ws = new MemoryWorkspace("unknown");
    ws.ide.getBranch = never;
    const { tags, files } = await retrieve(ws);
    expect(tags.map((t) => t.branch)).not.toContain("NONE");
    expect(files).toEqual([]);
  });

  it("keeps the branches of other folders when one lookup is slow", async () => {
    const slow = new MemoryWorkspace("slow");
    const fast = await indexedWorkspace("develop");
    fast.ide.getWorkspaceDirs = async () => [slow.root, fast.root];
    fast.ide.getBranch = (dir) =>
      dir === slow.root ? never() : Promise.resolve("develop");
    const { tags } = await retrieve(fast);
    expect(tags).toContainEqual({ directory: fast.root, branch: "develop" });
  });
});
