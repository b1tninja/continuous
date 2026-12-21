import { describe, expect, it } from "vitest";
import {
  compareVersions,
  newerInstalledVersion,
  parseVersion,
} from "./newerInstalledVersion";

const ID = "b1tninja.continuous";

describe("parseVersion", () => {
  it("reads three numbers and nothing else", () => {
    expect(parseVersion("2.74.0")).toEqual([2, 74, 0]);
    expect(parseVersion("10.0.12")).toEqual([10, 0, 12]);
    expect(parseVersion("2.74")).toBeUndefined();
    expect(parseVersion("2.74.0-rc1")).toBeUndefined();
    expect(parseVersion("")).toBeUndefined();
  });
});

describe("compareVersions", () => {
  it("orders by major, minor, then patch, numerically", () => {
    expect(compareVersions([2, 74, 0], [2, 74, 0])).toBe(0);
    expect(compareVersions([2, 74, 1], [2, 74, 0])).toBeGreaterThan(0);
    expect(compareVersions([2, 9, 0], [2, 74, 0])).toBeLessThan(0);
    expect(compareVersions([3, 0, 0], [2, 99, 99])).toBeGreaterThan(0);
  });
});

describe("newerInstalledVersion", () => {
  it("finds a newer version installed beside the running one", () => {
    expect(
      newerInstalledVersion(
        "2.72.0",
        [
          "b1tninja.continuous-2.72.0-win32-x64",
          "b1tninja.continuous-2.74.0-win32-x64",
        ],
        ID,
      ),
    ).toBe("2.74.0");
  });

  it("answers the newest when several are newer, comparing numbers", () => {
    expect(
      newerInstalledVersion(
        "2.9.0",
        [
          "b1tninja.continuous-2.10.0",
          "b1tninja.continuous-2.74.0",
          "b1tninja.continuous-2.8.0",
        ],
        ID,
      ),
    ).toBe("2.74.0");
  });

  it("answers nothing when the running version is the newest or equal", () => {
    expect(
      newerInstalledVersion(
        "2.74.0",
        [
          "b1tninja.continuous-2.68.0-win32-x64",
          "b1tninja.continuous-2.74.0-win32-x64",
        ],
        ID,
      ),
    ).toBeUndefined();
    expect(newerInstalledVersion("2.74.0", [], ID)).toBeUndefined();
  });

  it("ignores other extensions, a longer name and names without a version", () => {
    expect(
      newerInstalledVersion(
        "2.0.0",
        [
          "other.continuous-9.0.0",
          "b1tninja.continuous-tools-9.0.0",
          "b1tninja.continuous-latest",
          ".obsolete",
        ],
        ID,
      ),
    ).toBeUndefined();
  });

  it("compares the id without regard to case", () => {
    expect(
      newerInstalledVersion("1.0.0", ["B1tninja.Continuous-1.1.0"], ID),
    ).toBe("1.1.0");
  });

  it("answers nothing when the running version cannot be read", () => {
    expect(
      newerInstalledVersion("dev", ["b1tninja.continuous-9.9.9"], ID),
    ).toBeUndefined();
  });
});
