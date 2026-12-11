import type { ChatHistoryItem, ToolCallState } from "core/index.js";
import { READ_HELD_TAG } from "core/tools/readDedup.js";
import { createLoop, startItemRun } from "core/util/loopMode.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { resetLoopMemory } from "../loop/loopSession.js";
import { getCurrentSession, startNewSession } from "../session.js";

import { cliReadWindow, dedupCliReadResult } from "./readDedup.js";

const svc = vi.hoisted(() => ({ ready: true }));
vi.mock("../services/index.js", () => ({
  services: {
    chatHistory: { isReady: () => svc.ready },
    toolPermissions: { getState: () => ({ currentMode: "normal" }) },
  },
}));

const FILE = Array.from({ length: 50 }, (_, i) => `row ${i + 1} of a.ts`).join(
  "\n",
);
const result = `Content of src/a.ts:\n${FILE}`;
const call = { name: "Read", arguments: { filepath: "src/a.ts" } };
const on = { env: {} as NodeJS.ProcessEnv };

const user = (content: string): ChatHistoryItem => ({
  message: { role: "user", content },
  contextItems: [],
});
function read(id: string): ChatHistoryItem {
  const state: ToolCallState = {
    toolCallId: id,
    toolCall: {
      id,
      type: "function",
      function: { name: "Read", arguments: '{"filepath":"src/a.ts"}' },
    },
    status: "done",
    parsedArgs: { filepath: "src/a.ts" },
    output: [{ name: "Tool Result", description: "", content: result }],
  };
  return {
    message: { role: "assistant", content: "", toolCalls: [] },
    contextItems: [],
    toolCallStates: [state],
  };
}

function startRunAt(historyIndex: number, freshContext?: boolean): void {
  const now = new Date("2026-12-10T09:00:00Z");
  const plan = {
    items: [{ id: "1", text: "the item", status: "in_progress" as const }],
    updatedAt: now.toISOString(),
  };
  getCurrentSession().taskPlan = plan;
  getCurrentSession().loop = startItemRun(
    createLoop(plan, { now, sessionTokens: 0, freshContext }),
    "1",
    historyIndex,
    now,
  );
}

describe("a Read in a Loop run is compared with what the run sends", () => {
  beforeEach(() => {
    svc.ready = true;
    resetLoopMemory();
    startNewSession();
  });

  it("a copy from before the run's fresh context is not pointed at", () => {
    // [user, read r1, run prompt]: the run sends from index 2 on
    const history = [user("go"), read("r1"), user("item prompt")];
    startRunAt(2);
    const out = dedupCliReadResult(call, result, cliReadWindow(history), on);
    expect(out.content).toBe(result);
  });

  it("a copy inside the run is", () => {
    const history = [user("go"), user("item prompt"), read("r1")];
    startRunAt(1);
    const out = dedupCliReadResult(call, result, cliReadWindow(history), on);
    expect(out.content.startsWith(READ_HELD_TAG)).toBe(true);
  });

  it("with the fresh context off, the whole conversation is the window", () => {
    const history = [user("go"), read("r1"), user("item prompt")];
    startRunAt(2, false);
    const out = dedupCliReadResult(call, result, cliReadWindow(history), on);
    expect(out.content.startsWith(READ_HELD_TAG)).toBe(true);
  });
});
