import { randomUUID } from "node:crypto";
import { afterAll } from "vitest";

import type {
  ContinueConfig,
  FileStatsMap,
  FileType,
  IContextProvider,
  IDE,
  ILLM,
  IndexTag,
} from "../..";
import type { ConfigHandler } from "../../config/ConfigHandler";
import { getComputeDeleteAddRemove } from "../refreshIndex";
import type { CodebaseIndex } from "../types";
import { walkDirCache } from "../walkDir";

let counter = 0;

// Count tokens in this thread: the tokenizer worker is not found from vitest
const savedIsBinary = process.env.IS_BINARY;
process.env.IS_BINARY = "true";
afterAll(() => {
  if (savedIsBinary === undefined) delete process.env.IS_BINARY;
  else process.env.IS_BINARY = savedIsBinary;
});

/**
 * A workspace held in memory, for indexing tests. Every instance gets a root
 * of its own, because all test files of a run share one index database.
 */
export class MemoryWorkspace {
  readonly root: string;
  branch = "main";
  private files = new Map<string, { content: string; modified: number }>();
  private clock = Date.now() - 1_000_000;
  readonly ide: IDE;

  constructor(name = "ws", root?: string) {
    this.root = root ?? `file:///${name}-${randomUUID().slice(0, 8)}`;
    this.ide = this.createIde();
  }

  uri(relative: string): string {
    return `${this.root}/${relative}`;
  }

  /**
   * The root is appended to the content: the index stores identical content
   * once, under the path it was first seen at.
   */
  write(relative: string, content: string): string {
    const uri = this.uri(relative);
    content = `${content}\n// ${uri}\n`;
    // Later than any earlier indexing run, so the change is noticed
    this.clock = Math.max(this.clock + 1, Date.now() + 60_000 * ++counter);
    this.files.set(uri, { content, modified: this.clock });
    walkDirCache.invalidate();
    return uri;
  }

  remove(relative: string): string {
    const uri = this.uri(relative);
    this.files.delete(uri);
    walkDirCache.invalidate();
    return uri;
  }

  private list(dir: string): [string, FileType][] {
    const prefix = `${dir.replace(/\/$/, "")}/`;
    const entries = new Map<string, FileType>();
    for (const uri of this.files.keys()) {
      if (!uri.startsWith(prefix)) continue;
      const [name, ...rest] = uri.slice(prefix.length).split("/");
      entries.set(name, (rest.length > 0 ? 2 : 1) as FileType);
    }
    return [...entries];
  }

  private createIde(): IDE {
    const ide = {
      getWorkspaceDirs: async () => [this.root],
      getBranch: async () => this.branch,
      getRepoName: async () => undefined,
      getTags: async (artifactId: string): Promise<IndexTag[]> => [
        { directory: this.root, branch: this.branch, artifactId },
      ],
      getIdeSettings: async () => ({
        remoteConfigServerUrl: undefined,
        remoteConfigSyncPeriod: 60,
        userToken: "",
        continueTestEnvironment: "none",
        pauseCodebaseIndexOnStart: false,
      }),
      getOpenFiles: async () => [],
      showToast: async () => {},
      listDir: async (dir: string) => this.list(dir),
      fileExists: async (uri: string) =>
        this.files.has(uri) || this.list(uri).length > 0,
      readFile: async (uri: string) => {
        const file = this.files.get(uri);
        if (!file) throw new Error(`ENOENT: ${uri}`);
        return file.content;
      },
      getFileStats: async (uris: string[]) => {
        const stats: FileStatsMap = {};
        for (const uri of uris) {
          const file = this.files.get(uri);
          if (!file) throw new Error(`ENOENT: ${uri}`);
          stats[uri] = {
            lastModified: file.modified,
            size: file.content.length,
          };
        }
        return stats;
      },
    };
    return ide as unknown as IDE;
  }

  /** Bring `indexes` up to date for the current branch, as the indexer does. */
  async index(...indexes: CodebaseIndex[]): Promise<void> {
    const stats = await this.ide.getFileStats([...this.files.keys()]);
    for (const index of indexes) {
      const tag = {
        directory: this.root,
        branch: this.branch,
        artifactId: index.artifactId,
      };
      const [results, , markComplete] = await getComputeDeleteAddRemove(
        tag,
        stats,
        (uri) => this.ide.readFile(uri),
        undefined,
      );
      for await (const _ of index.update(tag, results, markComplete, "")) {
      }
    }
  }
}

export function fakeConfig(
  overrides: {
    providers?: IContextProvider[];
    embed?: Partial<ILLM> | null;
    rerank?: Partial<ILLM> | null;
  } & Partial<ContinueConfig> = {},
): ContinueConfig {
  const { providers = [], embed = null, rerank = null, ...rest } = overrides;
  return {
    contextProviders: providers,
    tools: [],
    selectedModelByRole: { embed, rerank },
    ...rest,
  } as unknown as ContinueConfig;
}

export function fakeConfigHandler(initial: ContinueConfig) {
  let config = initial;
  const listeners: ((result: { config: ContinueConfig }) => unknown)[] = [];
  const handler = {
    loadConfig: async () => ({ config }),
    onConfigUpdate: (listener: (typeof listeners)[number]) => {
      listeners.push(listener);
    },
  };
  return {
    handler: handler as unknown as ConfigHandler,
    update: async (next: ContinueConfig) => {
      config = next;
      for (const listener of listeners) await listener({ config });
    },
  };
}

export function fakeLlm(): ILLM {
  return {
    title: "test model",
    model: "test-model",
    contextLength: 100_000,
    countTokens: (text: string) => Math.ceil(text.length / 4),
  } as unknown as ILLM;
}

/** Filler files, so that a match in one file stands out to full text search. */
export function addFiller(ws: MemoryWorkspace, count = 12) {
  for (let i = 0; i < count; i++) {
    ws.write(
      `filler/ledger${i}.txt`,
      `Quarterly ledger ${i} sums invoices and payroll for ${ws.root}.\n`,
    );
  }
}
