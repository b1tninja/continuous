import { v4 as uuidv4 } from "uuid";
import { describe, expect, it } from "vitest";

import type { ChatHistoryItem, Session } from "../index.js";

import { HistoryManager } from "./history.js";
import { serializeSession } from "./sessionFile.js";

const at = Date.UTC(2026, 11, 10, 17, 5, 0);

/** A turn with every time the chat shows (issue #1075). */
function timedSession(): Session {
  const toolCall = {
    id: "t1",
    type: "function" as const,
    function: { name: "run_terminal_command", arguments: '{"command":"ls"}' },
  };
  const history: ChatHistoryItem[] = [
    {
      message: { role: "user", content: "list the files" },
      contextItems: [],
      createdAt: at,
    },
    {
      message: { role: "assistant", content: "", toolCalls: [toolCall] },
      contextItems: [],
      createdAt: at + 1_000,
      toolCallStates: [
        {
          toolCallId: "t1",
          toolCall,
          status: "done",
          parsedArgs: { command: "ls" },
          startedAt: at + 2_000,
          endedAt: at + 6_200,
        },
      ],
    },
    {
      message: { role: "tool", content: "a.ts", toolCallId: "t1" },
      contextItems: [],
      createdAt: at + 6_200,
    },
  ];
  return {
    sessionId: uuidv4(),
    title: "Times",
    workspaceDirectory: "/ws",
    history,
  };
}

const times = (s: Session) =>
  s.history.map((item) => [
    item.createdAt,
    item.toolCallStates?.map((c) => [c.startedAt, c.endedAt]),
  ]);

describe("message times are kept with the session (issue #1075)", () => {
  it("in the JSON file", () => {
    const s = timedSession();
    expect(times(JSON.parse(serializeSession(s)))).toEqual(times(s));
    const m = new HistoryManager();
    m.setSessionLog(false);
    m.save(s);
    expect(times(new HistoryManager().load(s.sessionId))).toEqual(times(s));
  });

  it("in the append-only log", async () => {
    const s = timedSession();
    const m = new HistoryManager();
    m.setSessionLog(true);
    m.save(s);
    await m.flush(s.sessionId);
    const loaded = new HistoryManager();
    loaded.setSessionLog(true);
    expect(times(loaded.load(s.sessionId))).toEqual(times(s));
  });

  it("and an old session without them loads with none", () => {
    const s = timedSession();
    for (const item of s.history) {
      delete item.createdAt;
      for (const c of item.toolCallStates ?? []) {
        delete c.startedAt;
        delete c.endedAt;
      }
    }
    const m = new HistoryManager();
    m.setSessionLog(false);
    m.save(s);
    const loaded = new HistoryManager().load(s.sessionId);
    expect(loaded.history.every((i) => i.createdAt === undefined)).toBe(true);
  });
});
