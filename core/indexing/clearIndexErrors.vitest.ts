import { describe, expect, it } from "vitest";
import { shouldClearIndexesOn } from "./clearIndexErrors";

describe("shouldClearIndexesOn", () => {
  it("matches the LanceDB length error with real numbers", () => {
    expect(
      shouldClearIndexesOn(
        "Invalid argument error: Values length 384 is less than the length (768) multiplied by the value size (4)",
      ),
    ).toBe(true);
  });

  it("matches damaged-database codes", () => {
    for (const code of [
      "SQLITE_CONSTRAINT",
      "SQLITE_ERROR",
      "SQLITE_CORRUPT",
      "SQLITE_IOERR",
      "SQLITE_FULL",
    ]) {
      expect(shouldClearIndexesOn(`${code}: something`)).toBe(true);
    }
  });

  it("leaves a busy database alone", () => {
    expect(shouldClearIndexesOn("SQLITE_BUSY: database is locked")).toBe(false);
  });
});
