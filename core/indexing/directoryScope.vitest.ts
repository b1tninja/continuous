import { describe, expect, it } from "vitest";

import { openSqliteDatabase } from "../util/sqlite";
import { directoryFilter } from "./directoryFilter";
import { belowAnyCondition, storedSpellings } from "./directoryScope";

const PATHS = [
  "file:///c%3A/work/app/src/a.ts",
  "file:///C:/work/app/src/deep/b.ts",
  "file:///c%3A/work/app/src2/c.ts",
  "file:///c%3A/work/app/my%20lib/d.ts",
  "file:///c%3A/work/app/lib(1)/e.ts",
  "file:///c%3A/work/app/lib%281%29/f.ts",
  "file:///c%3A/work/app/src/./g.ts",
  "file:///c%3A/work/app/100%25_x/h.ts",
  "file:///home/me/app/i.ts",
  "file://server/share/app/j.ts",
  "vscode-remote://ssh-remote%2Bhost/home/app/k.ts",
];

const DIRECTORIES = [
  "file:///C:/work/app/src",
  "file:///c%3A/work/app/src/",
  "file:///c:/work/app/my lib",
  "file:///c%3A/work/app/lib%281%29",
  "file:///c%3A/work/app/100%25_x",
  "file:///c%3A/work",
  "file:///c%3A/work/app/src/a.ts",
  "file:///",
  "file://server/share",
  "file://server/share/app",
  "vscode-remote://ssh-remote+host/home",
  "file:///nowhere",
];

describe("folder scope in SQL", () => {
  it("finds every stored spelling of one folder", () => {
    expect(storedSpellings("file:///c:/work/app/lib(1)", PATHS).sort()).toEqual(
      ["file:///c%3A/work/app/lib%281%29", "file:///c%3A/work/app/lib(1)"],
    );
  });

  it("selects the same paths as comparing each one", async () => {
    const db = await openSqliteDatabase(":memory:");
    await db.exec("CREATE TABLE t (path TEXT NOT NULL)");
    for (const path of PATHS) await db.run("INSERT INTO t VALUES (?)", [path]);

    for (const directory of DIRECTORIES) {
      const { sql, params } = belowAnyCondition(
        "path",
        storedSpellings(directory, PATHS),
      );
      const rows: { path: string }[] = await db.all(
        `SELECT path FROM t WHERE ${sql}`,
        params,
      );
      expect(rows.map((r) => r.path).sort(), directory).toEqual(
        PATHS.filter(directoryFilter(directory)).sort(),
      );
    }
    await db.close();
  });
});
