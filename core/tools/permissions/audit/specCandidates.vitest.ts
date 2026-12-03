import { describe, expect, it } from "vitest";
import type { AuditCallRow } from "./reader";
import { rankSpecCandidates } from "./specCandidates";

let n = 0;
function row(over: Partial<AuditCallRow> & { command?: string }): AuditCallRow {
  const { command, ...rest } = over;
  return {
    session: "s1",
    callId: `c${n++}`,
    tool: "runTerminalCommand",
    ts: "2026-11-01T09:00:00.000Z",
    policy: "allow",
    by: "person",
    asked: true,
    argsMasked: JSON.stringify({ command: command ?? "ls" }),
    decisions: [],
    ...rest,
  };
}

const many = (command: string, count: number, over = {}) =>
  Array.from({ length: count }, () => row({ command, ...over }));

describe("rankSpecCandidates", () => {
  it("ranks programs with no spec by the answers the person gave", () => {
    const out = rankSpecCandidates([
      ...many("frobnicate --all", 3),
      ...many("zork build", 5),
      ...many("quux", 2, { policy: "deny" }),
    ]);
    expect(out.map((c) => [c.program, c.allowed, c.denied])).toEqual([
      ["zork", 5, 0],
      ["frobnicate", 3, 0],
      ["quux", 0, 2],
    ]);
  });

  it("leaves out programs that already have a spec", () => {
    const out = rankSpecCandidates([
      ...many("git push", 4),
      ...many("rm -rf x", 4),
      ...many("FOO=1 sudo ls", 4),
    ]);
    expect(out.map((c) => c.program)).toEqual([]);
  });

  it("counts a program once per call and reads each part", () => {
    const out = rankSpecCandidates(many("FOO=1 zork a && zork b | quux", 2));
    expect(out.map((c) => [c.program, c.allowed])).toEqual([
      ["quux", 2],
      ["zork", 2],
    ]);
  });

  it("reads only asks the person answered", () => {
    const out = rankSpecCandidates(
      [
        ...many("zork", 3, { asked: false }),
        ...many("zork", 3, { by: "reviewer" }),
        ...many("zork", 3, { policy: "ask" }),
        ...many("zork", 3, { tool: "readFile" }),
      ],
      { minCount: 1 },
    );
    expect(out).toEqual([]);
  });

  it("skips a row with a masked value", () => {
    const masked = many("zork --token «masked:token»", 3);
    expect(rankSpecCandidates(masked)).toEqual([]);
  });

  it("applies the minimum, the limit and a stable order", () => {
    const rows = [...many("bb", 2), ...many("aa", 2), ...many("cc", 1)];
    expect(rankSpecCandidates(rows).map((c) => c.program)).toEqual([
      "aa",
      "bb",
    ]);
    expect(
      rankSpecCandidates(rows, { minCount: 1, limit: 1 }).map((c) => c.program),
    ).toEqual(["aa"]);
  });

  it("keeps up to three distinct examples and drops the directory and .exe", () => {
    const out = rankSpecCandidates([
      row({ command: "C:\\tools\\Zork.exe a" }),
      row({ command: "/opt/bin/zork b" }),
      row({ command: "zork b" }),
      row({ command: "zork c" }),
      row({ command: "zork d" }),
    ]);
    expect(out[0].program).toBe("zork");
    expect(out[0].examples).toHaveLength(3);
    expect(new Set(out[0].examples).size).toBe(3);
  });
});
