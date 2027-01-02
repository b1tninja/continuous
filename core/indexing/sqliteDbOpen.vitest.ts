import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const state = vi.hoisted(() => ({ file: "", opened: 0, fail: false }));

vi.mock("../util/paths.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../util/paths.js")>()),
  getIndexSqlitePath: () => state.file,
}));
vi.mock("../util/sqlite.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../util/sqlite.js")>();
  return {
    ...actual,
    openSqliteDatabase: async (file: string) => {
      state.opened++;
      if (state.fail) throw new Error("SQLite unavailable");
      return actual.openSqliteDatabase(file);
    },
  };
});

import { IndexLock, SqliteDb } from "./refreshIndex";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "index-open-"));
let count = 0;

describe("opening the index database", () => {
  beforeEach(() => {
    state.file = path.join(dir, `index-${++count}.sqlite`);
    state.opened = 0;
    state.fail = false;
    SqliteDb.db = null;
  });
  afterEach(async () => {
    await SqliteDb.db?.close();
    SqliteDb.db = null;
  });
  afterAll(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("gives callers that ask at once one connection", async () => {
    const [a, b, c] = await Promise.all([
      SqliteDb.get(),
      SqliteDb.get(),
      SqliteDb.get(),
    ]);
    expect(b).toBe(a);
    expect(c).toBe(a);
    expect(state.opened).toBe(1);
  });

  it("has its tables for a caller that asks while they are created", async () => {
    const first = SqliteDb.get();
    // Ask again on every turn of the event loop until the open is done
    let done = false;
    const settled = first.finally(() => {
      done = true;
    });
    const later: Promise<unknown>[] = [];
    while (!done) {
      later.push(IndexLock.isLocked());
      await new Promise((resolve) => setImmediate(resolve));
    }
    await settled;
    expect(later.length).toBeGreaterThan(0);
    expect(await Promise.all(later)).toEqual(later.map(() => undefined));
  });

  it("tries again after a failed open", async () => {
    state.fail = true;
    const results = await Promise.allSettled([SqliteDb.get(), SqliteDb.get()]);
    expect(results.map((r) => r.status)).toEqual(["rejected", "rejected"]);
    expect(state.opened).toBe(1);

    state.fail = false;
    await expect(IndexLock.isLocked()).resolves.toBeUndefined();
  });

  it("keeps no connection when the tables cannot be created", async () => {
    fs.writeFileSync(state.file, "this is not a database ".repeat(100));
    await expect(SqliteDb.get()).rejects.toThrow();
    expect(SqliteDb.db).toBeNull();

    fs.rmSync(state.file);
    await expect(IndexLock.isLocked()).resolves.toBeUndefined();
  });
});
