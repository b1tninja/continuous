// Loaded first: the retrieval pipelines and the tools import each other
import "../tools/callTool";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type {
  ContextIndexingType,
  ContextProviderExtras,
  IContextProvider,
  IndexingProgressUpdate,
  Tool,
} from "..";
import CodebaseContextProvider from "../context/providers/CodebaseContextProvider";
import CodeContextProvider from "../context/providers/CodeContextProvider";
import FolderContextProvider from "../context/providers/FolderContextProvider";
import RepoMapContextProvider from "../context/providers/RepoMapContextProvider";
import { codebaseTool } from "../tools/definitions/codebaseTool";
import { viewRepoMapTool } from "../tools/definitions/viewRepoMap";
import { CodebaseIndexer } from "./CodebaseIndexer";
import { CodeSnippetsCodebaseIndex } from "./CodeSnippetsIndex";
import { orderByDependency, plannedIndexTypes } from "./indexPlan";
import { LanceDbIndex } from "./LanceDbIndex";
import { SqliteDb } from "./refreshIndex";
import {
  addFiller,
  fakeConfig,
  fakeConfigHandler,
  fakeLlm,
  MemoryWorkspace,
} from "./test/memoryWorkspace";
import type { CodebaseIndex } from "./types";

vi.setConfig({ testTimeout: 20_000 });

const embed = {
  title: "embedder",
  underlyingProviderName: "fake",
  embeddingId: "fake",
  maxEmbeddingChunkSize: 400,
};

const provider = (...types: ContextIndexingType[]) =>
  ({
    description: { title: "custom", dependsOnIndexing: types },
  }) as unknown as IContextProvider;
const plain = { description: { title: "file" } } as IContextProvider;

async function setup(config = fakeConfig()) {
  const ws = new MemoryWorkspace("plan");
  const { handler, update } = fakeConfigHandler(config);
  const refresh = vi
    .spyOn(CodebaseIndexer.prototype, "refreshCodebaseIndex")
    .mockResolvedValue();
  const indexer = new CodebaseIndexer(handler, ws.ide);
  await indexer.initPromise;
  const indexes = (): Promise<CodebaseIndex[]> =>
    (indexer as any).getIndexesToBuild();
  const ids = async () => (await indexes()).map((i) => i.artifactId);
  return { ws, indexer, update, refresh, indexes, ids };
}

beforeEach(() => {
  vi.spyOn(LanceDbIndex, "create").mockResolvedValue({
    artifactId: "vectordb::fake",
  } as unknown as LanceDbIndex);
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("which indexes are built", () => {
  it("builds chunks, then full text search, for @codebase without an embed model", async () => {
    const { ids } = await setup(
      fakeConfig({ providers: [new CodebaseContextProvider({})] }),
    );
    expect(await ids()).toEqual(["chunks", "sqliteFts"]);
    expect(LanceDbIndex.create).not.toHaveBeenCalled();
  });

  it("adds embeddings last when an embed model is selected", async () => {
    const { ids } = await setup(
      fakeConfig({
        providers: [
          new CodebaseContextProvider({}),
          new CodeContextProvider({}),
        ],
        embed,
      }),
    );
    expect(await ids()).toEqual([
      "chunks",
      "sqliteFts",
      "codeSnippets",
      "vectordb::fake",
    ]);
  });

  it("builds nothing when nothing configured reads an index", async () => {
    for (const model of [null, embed]) {
      const { ids, refresh } = await setup(
        fakeConfig({ providers: [plain], embed: model }),
      );
      expect(await ids()).toEqual([]);
      expect(refresh).not.toHaveBeenCalled();
      vi.mocked(CodebaseIndexer.prototype.refreshCodebaseIndex).mockRestore();
    }
  });

  it("builds nothing when indexing is disabled", async () => {
    for (const model of [null, embed]) {
      const { ids, refresh } = await setup(
        fakeConfig({
          providers: [new CodebaseContextProvider({})],
          embed: model,
          disableIndexing: true,
        }),
      );
      expect(await ids()).toEqual([]);
      expect(refresh).not.toHaveBeenCalled();
      vi.mocked(CodebaseIndexer.prototype.refreshCodebaseIndex).mockRestore();
    }
  });

  it("chunks with the embed model's size, or the default without one", async () => {
    const size = async (model: typeof embed | null) => {
      const { indexes } = await setup(
        fakeConfig({ providers: [provider("chunk")], embed: model }),
      );
      return ((await indexes())[0] as any).maxChunkSize;
    };
    expect(await size(embed)).toBe(400);
    vi.restoreAllMocks();
    expect(await size(null)).toBe(500);
  });

  it("builds snippets for a repo map that shows signatures", () => {
    const plan = (options: object) =>
      plannedIndexTypes(
        fakeConfig({ providers: [new RepoMapContextProvider(options)] }),
      );
    expect(plan({})).toEqual(["codeSnippets"]);
    expect(plan({ includeSignatures: false })).toEqual([]);
  });

  it("builds the local indexes for the experimental index tools", () => {
    expect(
      plannedIndexTypes(
        fakeConfig({ tools: [viewRepoMapTool, codebaseTool], embed }),
      ),
    ).toEqual(["chunk", "fullTextSearch", "codeSnippets"]);
    const foreign = { ...codebaseTool, group: "some-mcp-server" } as Tool;
    expect(plannedIndexTypes(fakeConfig({ tools: [foreign] }))).toEqual([]);
  });
});

describe("orderByDependency", () => {
  it("puts chunks first whatever order was asked for", () => {
    expect(
      orderByDependency(["embeddings", "fullTextSearch", "chunk", "chunk"]),
    ).toEqual(["chunk", "fullTextSearch", "embeddings"]);
  });

  it("adds the chunks full text search reads", () => {
    expect(orderByDependency(["fullTextSearch"])).toEqual([
      "chunk",
      "fullTextSearch",
    ]);
  });
});

describe("handleConfigUpdate without an embed model", () => {
  const withCodebase = () =>
    fakeConfig({ providers: [new CodebaseContextProvider({})] });

  it("starts indexing on the first config and not again for the same one", async () => {
    const { ws, refresh, update } = await setup(withCodebase());
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledWith([ws.root]);
    await update(withCodebase());
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("starts indexing when a consumer is added later", async () => {
    const { refresh, update } = await setup(fakeConfig());
    expect(refresh).not.toHaveBeenCalled();
    await update(withCodebase());
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("starts indexing when indexing is turned back on or an embed model is chosen", async () => {
    const { refresh, update } = await setup({
      ...withCodebase(),
      disableIndexing: true,
    });
    expect(refresh).not.toHaveBeenCalled();
    await update(withCodebase());
    expect(refresh).toHaveBeenCalledTimes(1);
    await update(
      fakeConfig({ providers: [new CodebaseContextProvider({})], embed }),
    );
    expect(refresh).toHaveBeenCalledTimes(2);
    await update({ ...withCodebase(), disableIndexing: true });
    expect(refresh).toHaveBeenCalledTimes(2);
  });
});

describe("searching an index built without an embed model", () => {
  async function indexed() {
    const ws = new MemoryWorkspace("search");
    addFiller(ws);
    ws.write(
      "auth/session.txt",
      "Authentication middleware validates credentials before dispatch.",
    );
    const config = fakeConfig({
      providers: [new CodebaseContextProvider({}), new CodeContextProvider({})],
    });
    vi.spyOn(
      CodeSnippetsCodebaseIndex.prototype,
      "getSnippetsInFile",
    ).mockImplementation(async (path) =>
      path.endsWith("session.txt")
        ? [
            {
              title: "validate",
              signature: "fn validate()",
              content: "fn validate() {}",
              startLine: 0,
              endLine: 0,
            },
          ]
        : [],
    );
    const indexer = new CodebaseIndexer(
      fakeConfigHandler(config).handler,
      ws.ide,
    );
    await indexer.initPromise;
    await indexer.refreshPromise;
    const state: IndexingProgressUpdate = indexer.currentIndexingState;
    const extras = (overrides: Partial<ContextProviderExtras> = {}) =>
      ({
        config,
        fullInput: "authentication middleware",
        embeddingsProvider: null,
        reranker: null,
        llm: fakeLlm(),
        ide: ws.ide,
        selectedCode: [],
        fetch: fetch as never,
        isInAgentMode: false,
        ...overrides,
      }) as ContextProviderExtras;
    return { ws, config, state, extras };
  }

  const uris = (items: { uri?: { value: string } }[]) =>
    items.flatMap((i) => (i.uri ? [i.uri.value] : []));

  it("stores full text rows for every chunked file", async () => {
    const { ws, state } = await indexed();
    expect(state.status).toBe("done");
    expect(state.warnings).toBeUndefined();
    const db = await SqliteDb.get();
    const count = async (table: string) =>
      (
        await db.get(
          `SELECT COUNT(DISTINCT path) AS n FROM ${table} WHERE instr(path, ?) = 1`,
          [`${ws.root}/`],
        )
      ).n;
    expect(await count("chunks")).toBe(13);
    expect(await count("fts_metadata")).toBe(13);
  });

  it("@codebase and @folder answer from full text search", async () => {
    const { ws, extras } = await indexed();
    const hit = ws.uri("auth/session.txt");
    expect(
      uris(await new CodebaseContextProvider({}).getContextItems("", extras())),
    ).toEqual([hit]);
    expect(
      uris(
        await new FolderContextProvider({}).getContextItems(
          ws.uri("auth"),
          extras(),
        ),
      ),
    ).toEqual([hit]);
    expect(
      await new FolderContextProvider({}).getContextItems(
        ws.uri("filler"),
        extras(),
      ),
    ).toEqual([]);
    expect(LanceDbIndex.create).not.toHaveBeenCalled();
  });

  it("@codebase works with a reranker and no embed model", async () => {
    const { ws, config, extras } = await indexed();
    const rerank = {
      rerank: async (_q: string, c: unknown[]) => c.map(() => 1),
    };
    const withRerank = {
      ...config,
      selectedModelByRole: { ...config.selectedModelByRole, rerank },
    } as any;
    const items = await new CodebaseContextProvider({}).getContextItems(
      "",
      extras({ config: withRerank, reranker: rerank as any }),
    );
    expect(uris(items)).toEqual([ws.uri("auth/session.txt")]);
  });

  it("@code lists the indexed snippets", async () => {
    const { ws, config } = await indexed();
    const items = await new CodeContextProvider({}).loadSubmenuItems({
      config,
      ide: ws.ide,
      fetch: fetch as never,
    });
    expect(items.map((i) => i.title)).toEqual(["validate"]);
  });

  it("@codebase returns nothing, without failing, before any index exists", async () => {
    const ws = new MemoryWorkspace("empty");
    const items = await new CodebaseContextProvider({}).getContextItems("", {
      config: fakeConfig(),
      fullInput: "authentication middleware",
      embeddingsProvider: null,
      reranker: null,
      llm: fakeLlm(),
      ide: ws.ide,
      selectedCode: [],
      fetch: fetch as never,
      isInAgentMode: false,
    });
    expect(items).toEqual([]);
  });
});
