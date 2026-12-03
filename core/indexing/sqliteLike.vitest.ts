import { open } from "sqlite";
import sqlite3 from "sqlite3";
import { describe, expect, it } from "vitest";
import { sqliteLikeClauses, sqliteLikePrefixPattern } from "./sqliteLike";

describe("sqliteLikePrefixPattern", () => {
  it("escapes the LIKE wildcards and the escape character", () => {
    expect(sqliteLikePrefixPattern("file:///my_app")).toBe("file:///my\\_app%");
    expect(sqliteLikePrefixPattern("a%b\\c")).toBe("a\\%b\\\\c%");
  });
});

describe("sqliteLikeClauses", () => {
  it("builds one clause per pattern", () => {
    expect(sqliteLikeClauses("path", 2)).toBe(
      "path LIKE ? ESCAPE '\\' OR path LIKE ? ESCAPE '\\'",
    );
  });

  it("matches only paths under the literal directory in a real database", async () => {
    const db = await open({ filename: ":memory:", driver: sqlite3.Database });
    await db.exec("CREATE TABLE t (path TEXT)");
    for (const p of [
      "file:///my_app/a.ts",
      "file:///myXapp/b.ts",
      "file:///100%/c.ts",
      "file:///100abc/d.ts",
    ]) {
      await db.run("INSERT INTO t VALUES (?)", [p]);
    }
    const query = async (dirs: string[]) =>
      (
        await db.all(
          `SELECT path FROM t WHERE ${sqliteLikeClauses("path", dirs.length)} ORDER BY path`,
          dirs.map(sqliteLikePrefixPattern),
        )
      ).map((r) => r.path);

    expect(await query(["file:///my_app"])).toEqual(["file:///my_app/a.ts"]);
    expect(await query(["file:///100%"])).toEqual(["file:///100%/c.ts"]);
    expect(await query(["file:///my_app", "file:///100%"])).toEqual([
      "file:///100%/c.ts",
      "file:///my_app/a.ts",
    ]);
    await db.close();
  });
});
