import { describe, expect, it } from "vitest";

import {
  placeEnvironment,
  withNotices,
  type EnvironmentNotice,
} from "./environmentMessages";
import type { EnvironmentSnapshot } from "./environmentPrompt";
import {
  CLI_COMMANDS_ADVICE,
  commandsBlock,
  NO_COMMANDS_RUNNING,
  startedAgo,
  turnContextNotices,
  type EditorTurnParts,
  type RunningCommandInfo,
  type TurnContextInput,
} from "./environmentTurn";

const parts = (active: string, tabs?: string): EditorTurnParts => ({
  key: `Active file: ${active}`,
  header: "Editor state when this message was sent (...):",
  lines: [`Active file: ${active}`],
  empty: false,
  ...(tabs === undefined
    ? {}
    : { tabsKey: tabs, tabsLine: `Open tabs (${tabs})` }),
});
const NOTHING: EditorTurnParts = {
  key: "Active file: none (no file is open in the editor)",
  header: "H",
  lines: ["Active file: none (no file is open in the editor)"],
  empty: true,
};
const MIN = 60_000;
const DEV: RunningCommandInfo = {
  id: "cmd-3",
  command: "npm run dev",
  startedAt: 0,
};

/** Runs turns one after another, keeping the notices like a session does. */
function session() {
  let notices: EnvironmentNotice[] = [];
  return {
    get notices() {
      return notices;
    },
    turn(input: Partial<TurnContextInput> & { userTurn: number }) {
      const add = turnContextNotices({
        notices,
        fromTurn: 0,
        now: 6 * MIN,
        localDay: "2026-12-06",
        ...input,
      });
      notices = [...notices, ...add];
      return add;
    },
  };
}

describe("the editor block: only when the state changed", () => {
  it("first message: the full state; unchanged: nothing; changed: exactly one block", () => {
    const s = session();
    const first = s.turn({ userTurn: 0, editor: parts("a.ts") });
    expect(first).toHaveLength(1);
    expect(first[0].kind).toBe("editor");
    expect(first[0].text).toContain("Active file: a.ts");
    expect(s.turn({ userTurn: 1, editor: parts("a.ts") })).toEqual([]);
    const changed = s.turn({ userTurn: 2, editor: parts("b.ts") });
    expect(changed).toHaveLength(1);
    expect(changed[0].text).toContain("Active file: b.ts");
    expect(changed[0].userTurn).toBe(2);
  });

  it("nothing open on the first message sends nothing; closing the last file is told once", () => {
    const s = session();
    expect(s.turn({ userTurn: 0, editor: NOTHING })).toEqual([]);
    expect(s.turn({ userTurn: 1, editor: parts("a.ts") })).toHaveLength(1);
    const closed = s.turn({ userTurn: 2, editor: NOTHING });
    expect(closed[0].text).toContain("Active file: none");
    expect(s.turn({ userTurn: 3, editor: NOTHING })).toEqual([]);
  });

  it("a message that already carries a block keeps it (a retry adds nothing)", () => {
    const s = session();
    s.turn({ userTurn: 0, editor: parts("a.ts") });
    expect(s.turn({ userTurn: 0, editor: parts("b.ts") })).toEqual([]);
  });

  it("after a compaction or a resume (fromTurn) the full state is told again", () => {
    const s = session();
    s.turn({ userTurn: 0, editor: parts("a.ts") });
    expect(s.turn({ userTurn: 1, editor: parts("a.ts") })).toEqual([]);
    const again = s.turn({ userTurn: 2, fromTurn: 2, editor: parts("a.ts") });
    expect(again).toHaveLength(1);
    expect(again[0].text).toContain("Active file: a.ts");
  });

  it("full: the tabs line only when the set of tabs changed", () => {
    const s = session();
    const first = s.turn({ userTurn: 0, editor: parts("a.ts", "t1") });
    expect(first[0].text).toContain("Open tabs (t1)");
    const moved = s.turn({ userTurn: 1, editor: parts("b.ts", "t1") });
    expect(moved[0].text).not.toContain("Open tabs");
    const tabs = s.turn({ userTurn: 2, editor: parts("b.ts", "t2") });
    expect(tabs[0].text).toContain("Open tabs (t2)");
    expect(s.turn({ userTurn: 3, editor: parts("b.ts", "t2") })).toEqual([]);
  });

  it("no editor part (minimal, the CLI): no editor block", () => {
    const s = session();
    expect(s.turn({ userTurn: 0 })).toEqual([]);
  });
});

describe("the commands block", () => {
  it("names the running commands with their age and id, and how to end them", () => {
    expect(commandsBlock([DEV], 6 * MIN)).toBe(
      [
        '<context name="commands">',
        "Commands you started that are still running: `npm run dev` (started 6 minutes ago, id cmd-3). Check them before starting another server or watcher; end one with stop_command.",
        "</context>",
      ].join("\n"),
    );
    expect(commandsBlock([DEV], 6 * MIN, CLI_COMMANDS_ADVICE)).toContain(
      "read one with CheckBackgroundJob.",
    );
  });

  it("ages", () => {
    expect(startedAgo(0, 30_000)).toBe("less than a minute ago");
    expect(startedAgo(0, MIN)).toBe("1 minute ago");
    expect(startedAgo(0, 119 * MIN)).toBe("119 minutes ago");
    expect(startedAgo(0, 180 * MIN)).toBe("3 hours ago");
  });

  it("at most 10 commands named", () => {
    const many = Array.from({ length: 12 }, (_, i) => ({
      ...DEV,
      id: `cmd-${i}`,
    }));
    expect(commandsBlock(many, 0)).toContain("and 2 more.");
  });

  it("only when the set changes, then once that none are running", () => {
    const s = session();
    expect(s.turn({ userTurn: 0, commands: [] })).toEqual([]);
    expect(s.turn({ userTurn: 1, commands: [DEV] })[0].text).toContain(
      "`npm run dev`",
    );
    // The same set, older: nothing
    expect(s.turn({ userTurn: 2, commands: [DEV], now: 20 * MIN })).toEqual([]);
    const two = s.turn({
      userTurn: 3,
      commands: [DEV, { ...DEV, id: "cmd-5", command: "pytest -x" }],
    });
    expect(two[0].text).toContain("id cmd-5");
    const none = s.turn({ userTurn: 4, commands: [] });
    expect(none[0].text).toContain(NO_COMMANDS_RUNNING);
    expect(s.turn({ userTurn: 5, commands: [] })).toEqual([]);
  });

  it("after a resume nothing is known: no 'none running' line", () => {
    const s = session();
    s.turn({ userTurn: 0, commands: [DEV] });
    expect(s.turn({ userTurn: 1, fromTurn: 1, commands: [] })).toEqual([]);
  });
});

describe("placement: on the newest message, and earlier bytes never change", () => {
  const snapshot = { localDay: "2026-12-06" } as EnvironmentSnapshot;
  const msgs = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      role: i % 2 ? "assistant" : "user",
      text: `m${i}`,
    }));
  const place = (n: number, notices: readonly EnvironmentNotice[]) =>
    placeEnvironment(
      msgs(n),
      (m) => m.role === "user",
      (m, add) => ({ ...m, text: [m.text, ...add.notices].join("\n\n") }),
      undefined,
      notices,
    );

  it("a block recorded for turn 1 rides on that message in every later request", () => {
    const s = session();
    s.turn({ userTurn: 1, editor: parts("a.ts"), commands: [DEV] });
    const second = place(3, s.notices);
    expect(second[2].text).toContain('<context name="editor">');
    expect(second[2].text).toContain('<context name="commands">');
    s.turn({ userTurn: 2, editor: parts("a.ts"), commands: [DEV] });
    const third = place(5, s.notices);
    expect(third.slice(0, 3)).toEqual(second);
    expect(third[4].text).toBe("m4");
  });

  it("a date notice is still added on a later day: editor blocks are not date notices", () => {
    const s = session();
    s.turn({ userTurn: 0, editor: parts("a.ts") });
    const next = withNotices(snapshot, s.notices, 2, "2026-12-07");
    expect(next.notices.at(-1)?.text).toContain(
      "Today's date is now 2026-12-07",
    );
  });
});
