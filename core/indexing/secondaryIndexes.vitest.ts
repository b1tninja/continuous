import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { ILLM } from "..";
import type { IContinueServerClient } from "../continueServer/interface";
import { ChunkCodebaseIndex } from "./chunk/ChunkCodebaseIndex";
import { LanceDbIndex } from "./LanceDbIndex";
import { type DatabaseConnection, SqliteDb } from "./refreshIndex";
import { MemoryWorkspace } from "./test/memoryWorkspace";

let db: DatabaseConnection;

async function indexedColumns(table: string): Promise<string[][]> {
  const indexes: { name: string; origin: string }[] = await db.all(
    `PRAGMA index_list(${table})`,
  );
  const columns: string[][] = [];
  for (const { name, origin } of indexes) {
    if (origin !== "c") continue;
    const info: { name: string }[] = await db.all(
      `PRAGMA index_info("${name}")`,
    );
    columns.push(info.map((c) => c.name));
  }
  return columns;
}

async function dropIndexes(table: string) {
  const indexes: { name: string; origin: string }[] = await db.all(
    `PRAGMA index_list(${table})`,
  );
  for (const { name, origin } of indexes) {
    if (origin === "c") await db.exec(`DROP INDEX "${name}"`);
  }
}

async function plan(sql: string): Promise<string> {
  const rows: { detail: string }[] = await db.all(`EXPLAIN QUERY PLAN ${sql}`);
  return rows.map((r) => r.detail).join("\n");
}

/** Stands in for the native LanceDB module; only the SQLite side matters. */
function fakeLanceIndex(ws: MemoryWorkspace): LanceDbIndex {
  const table = { add: async () => {}, delete: async () => {} };
  (LanceDbIndex as any).lance = {
    connect: async () => ({
      tableNames: async () => [],
      createTable: async () => table,
      openTable: async () => table,
    }),
  };
  const embedder = {
    embeddingId: "fake",
    maxEmbeddingChunkSize: 500,
    embed: async (chunks: string[]) => chunks.map(() => [0.1, 0.2]),
  } as unknown as ILLM;
  return new (LanceDbIndex as any)(embedder, (uri: string) =>
    ws.ide.readFile(uri),
  );
}

describe("secondary SQLite indexes", () => {
  const ws = new MemoryWorkspace("secondary");
  const chunks = new ChunkCodebaseIndex(
    (uri) => ws.ide.readFile(uri),
    { connected: false } as IContinueServerClient,
    500,
  );
  let lance: LanceDbIndex;
  let savedLance: unknown;

  beforeAll(async () => {
    db = await SqliteDb.get();
    savedLance = (LanceDbIndex as any).lance;
    lance = fakeLanceIndex(ws);
  });
  afterAll(() => {
    (LanceDbIndex as any).lance = savedLance;
  });

  it("indexes chunks by cacheKey and path while indexing", async () => {
    ws.write("a.txt", "first");
    await ws.index(chunks);
    expect(await indexedColumns("chunks")).toEqual([["cacheKey", "path"]]);
    expect(
      await plan("SELECT * FROM chunks WHERE path = 'p' AND cacheKey = 'k'"),
    ).toMatch(/USING (COVERING )?INDEX/);
    expect(await plan("SELECT id FROM chunks WHERE cacheKey = 'k'")).toMatch(
      /USING (COVERING )?INDEX/,
    );
  });

  it("indexes lance_db_cache by cacheKey while indexing", async () => {
    await ws.index(lance);
    expect(await indexedColumns("lance_db_cache")).toEqual([["cacheKey"]]);
    expect(
      await plan(
        "SELECT * FROM lance_db_cache WHERE cacheKey = 'k' AND artifact_id = 'a'",
      ),
    ).toMatch(/USING (COVERING )?INDEX/);
  });

  it("adds them to an older database and tolerates running again", async () => {
    await dropIndexes("chunks");
    await dropIndexes("lance_db_cache");
    ws.write("b.txt", "second");
    await ws.index(chunks, lance);
    ws.write("c.txt", "third");
    await ws.index(chunks, lance);
    expect(await indexedColumns("chunks")).toHaveLength(1);
    expect(await indexedColumns("lance_db_cache")).toHaveLength(1);
  });
});
