import type { SessionEnvironment } from "core/index.js";
import { placeEnvironment } from "core/util/environmentMessages.js";
import { baseSnapshot } from "core/util/environmentSnapshot.js";
import { beforeEach, describe, expect, it } from "vitest";

import {
  isFreshUserTurn,
  noteRunningCommands,
  resetCommandsMemory,
  type RunningJob,
} from "./environmentCommands.js";

const MIN = 60_000;
const START = new Date(2026, 11, 6, 9, 0);

function env(detail: SessionEnvironment["detail"] = "standard") {
  return {
    snapshot: baseSnapshot({
      platform: "linux",
      env: { SHELL: "/bin/bash" },
      terminalShell: "default",
      cwd: "/home/jdoe/app",
      machine: {
        homedir: "/home/jdoe",
        userName: "jdoe",
        hostName: "cli-host",
        addresses: [],
        arch: "x64",
        release: "6.8.0",
      },
      now: START,
    }),
    detail,
  } as SessionEnvironment;
}

const DEV: RunningJob = {
  id: "bg-1-1",
  command: "npm run dev",
  startTime: START,
};

type Item = { message: { role: string }; conversationSummary?: string };
const turns = (n: number): Item[] => {
  const out: Item[] = [];
  for (let i = 0; i < n; i++) {
    if (i > 0) out.push({ message: { role: "assistant" } });
    out.push({ message: { role: "user" } });
  }
  return out;
};

beforeEach(() => resetCommandsMemory());

describe("the CLI's running background jobs, on a message the person typed", () => {
  it("names the job with its age and id, and how to read it; no output", () => {
    const e = env();
    const added = noteRunningCommands(e, turns(1), {
      sessionId: "s",
      jobs: [DEV],
      now: START.getTime() + 6 * MIN,
    });
    expect(added).toBe(true);
    expect(e.notices).toHaveLength(1);
    expect(e.notices![0].text).toBe(
      [
        '<context name="commands">',
        "Commands you started that are still running: `npm run dev` (started 6 minutes ago, id bg-1-1). Check them before starting another server or watcher; read one with CheckBackgroundJob.",
        "</context>",
      ].join("\n"),
    );
    expect(e.notices![0].userTurn).toBe(0);
  });

  it("only when the set changes, then once that none run, then nothing", () => {
    const e = env();
    const o = { sessionId: "s", now: START.getTime() };
    expect(noteRunningCommands(e, turns(1), { ...o, jobs: [] })).toBe(false);
    expect(noteRunningCommands(e, turns(2), { ...o, jobs: [DEV] })).toBe(true);
    expect(noteRunningCommands(e, turns(3), { ...o, jobs: [DEV] })).toBe(false);
    expect(noteRunningCommands(e, turns(4), { ...o, jobs: [] })).toBe(true);
    expect(e.notices!.at(-1)!.text).toContain(
      "No commands you started are still running.",
    );
    expect(noteRunningCommands(e, turns(5), { ...o, jobs: [] })).toBe(false);
    expect(e.notices!.map((n) => n.userTurn)).toEqual([1, 3]);
  });

  it("never on a request that continues after a tool result", () => {
    const e = env();
    const history = [
      ...turns(1),
      { message: { role: "assistant" } },
      { message: { role: "tool" } },
    ];
    expect(isFreshUserTurn(history)).toBe(false);
    expect(
      noteRunningCommands(e, history, { sessionId: "s", jobs: [DEV] }),
    ).toBe(false);
  });

  it("not at minimal", () => {
    const e = env("minimal");
    expect(
      noteRunningCommands(e, turns(1), { sessionId: "s", jobs: [DEV] }),
    ).toBe(false);
    expect(e.notices).toBeUndefined();
  });

  it("the command is cut at 120 characters and masked by the renderer", () => {
    const e = env();
    const token = "ghp_" + "aB3dE5gH7jK9mN1pQ3sT5vX7zA9cD1fG3hJ5".slice(0, 36);
    noteRunningCommands(e, turns(1), {
      sessionId: "s",
      jobs: [
        {
          ...DEV,
          command: `GITHUB_TOKEN=${token} node /home/jdoe/app/server.js ${"x".repeat(200)}`,
        },
      ],
    });
    const text = e.notices![0].text;
    expect(text).not.toContain(token);
    expect(text).not.toContain("jdoe");
    expect(text).toContain("more characters");
  });

  it("the block rides on its message; the earlier messages keep their bytes", () => {
    const e = env();
    const o = { sessionId: "s", now: START.getTime() };
    noteRunningCommands(e, turns(2), { ...o, jobs: [DEV] });
    const messages = (n: number) =>
      turns(n).map((t, i) => ({ role: t.message.role, content: `m${i}` }));
    const place = (n: number) =>
      placeEnvironment(
        messages(n),
        (m) => m.role === "user",
        (m, add) => ({
          ...m,
          content: [m.content, ...add.notices].join("\n\n"),
        }),
        undefined,
        e.notices,
      );
    const before = place(2);
    noteRunningCommands(e, turns(3), { ...o, jobs: [DEV] });
    const after = place(3);
    expect(after.slice(0, before.length)).toEqual(before);
    expect(before.at(-1)!.content).toContain("`npm run dev`");
  });
});
