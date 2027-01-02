import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { CodeSnippetsCodebaseIndex } from "./CodeSnippetsIndex";
import { type DatabaseConnection, SqliteDb } from "./refreshIndex";
import { MemoryWorkspace } from "./test/memoryWorkspace";
import { tagToString } from "./utils";

const artifactId = CodeSnippetsCodebaseIndex.artifactId;
let db: DatabaseConnection;

beforeAll(async () => {
  db = await SqliteDb.get();
  vi.spyOn(
    CodeSnippetsCodebaseIndex.prototype,
    "getSnippetsInFile",
  ).mockImplementation(async (_path, content) =>
    content
      .split("\n")
      .filter((line) => line.startsWith("fn "))
      .map((line, i) => ({
        title: line.slice(3),
        signature: line,
        content: `${line} {}`,
        startLine: i,
        endLine: i,
      })),
  );
});
afterAll(() => {
  vi.restoreAllMocks();
});

async function tagged(ws: MemoryWorkspace, branch: string) {
  const rows: { title: string }[] = await db.all(
    `SELECT cs.title FROM code_snippets cs
     JOIN code_snippets_tags t ON t.snippetId = cs.id
     WHERE t.tag = ? ORDER BY cs.title`,
    [tagToString({ directory: ws.root, branch, artifactId })],
  );
  return rows.map((r) => r.title);
}

async function listed(ws: MemoryWorkspace, branch: string) {
  return CodeSnippetsCodebaseIndex.getAll({
    directory: ws.root,
    branch,
    artifactId,
  });
}

describe.each([
  ["with", true],
  ["without", false],
])("snippet tags %s the unique indexes", (_name, unique) => {
  it("keeps one row per snippet and the right tags on every branch", async () => {
    const ws = new MemoryWorkspace("store");
    const index = new CodeSnippetsCodebaseIndex(ws.ide);
    await listed(ws, "main"); // creates the tables
    const restore = vi.spyOn(CodeSnippetsCodebaseIndex as any, "_createTables");
    if (!unique) {
      // What a database rebuilt after the one-time migration looks like
      await db.exec("DROP INDEX IF EXISTS idx_code_snippets_unique");
      await db.exec("DROP INDEX IF EXISTS idx_snippetId_tag");
      restore.mockResolvedValue(undefined);
    }
    try {
      ws.write("a.txt", "fn one\nfn two");
      await ws.index(index);
      const before = await listed(ws, "main");

      ws.branch = "dev";
      await ws.index(index);
      expect(await tagged(ws, "main")).toEqual(["one", "two"]);
      expect(await tagged(ws, "dev")).toEqual(["one", "two"]);
      expect(await listed(ws, "dev")).toEqual(before);

      ws.write("a.txt", "fn three");
      await ws.index(index);
      expect(await tagged(ws, "main")).toEqual(["one", "two"]);
      expect(await tagged(ws, "dev")).toEqual(["three"]);
    } finally {
      restore.mockRestore();
    }
  });
});

describe("@code on a database with damaged tags", () => {
  it("lists each snippet of the branch once", async () => {
    const ws = new MemoryWorkspace("damaged");
    const path = ws.write("a.txt", "fn one\nfn two");
    await ws.index(new CodeSnippetsCodebaseIndex(ws.ide));
    await db.run(
      `DELETE FROM code_snippets_tags WHERE snippetId IN
       (SELECT id FROM code_snippets WHERE path = ?)`,
      [path],
    );
    await db.exec("DROP INDEX IF EXISTS idx_code_snippets_unique");
    await db.run(
      `INSERT INTO code_snippets
         (path, cacheKey, content, title, signature, startLine, endLine)
       SELECT path, cacheKey, content, title, signature, startLine, endLine
       FROM code_snippets WHERE path = ?`,
      [path],
    );
    const restore = vi
      .spyOn(CodeSnippetsCodebaseIndex as any, "_createTables")
      .mockResolvedValue(undefined);
    try {
      expect((await listed(ws, "main")).map((i) => i.title)).toEqual([
        "one",
        "two",
      ]);
    } finally {
      restore.mockRestore();
      await db.run("DELETE FROM code_snippets WHERE path = ?", [path]);
    }
  });
});
