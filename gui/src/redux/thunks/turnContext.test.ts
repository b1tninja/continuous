import type {
  ChatHistoryItem,
  ModelDescription,
  SessionEnvironment,
} from "core";
import { readFileTool } from "core/tools/definitions/readFile";
import { runTerminalCommandTool } from "core/tools/definitions/runTerminalCommand";
import type { TurnContextAnswer } from "core/util/environmentTurn";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getEmptyRootState } from "../../util/test/mockStore";
import type { RootState } from "../store";
import { buildChatRequest } from "../util/buildChatRequest";
import {
  freshUserItem,
  needsTurnContext,
  recordTurnContext,
  resetTurnContextMemory,
} from "./turnContext";

const model: ModelDescription = {
  title: "Claude",
  model: "claude-sonnet-4-6",
  provider: "anthropic",
  underlyingProviderName: "anthropic",
};

const SNAPSHOT = {
  version: 1,
  takenAt: "2026-12-06T08:00:00.000Z",
  localDay: "2026-12-06",
  platform: "linux",
  shell: { shell: { kind: "posix", source: "spawned", label: "bash" } },
  workspace: { home: "/home/u", roots: ["file:///home/u/app"] },
} as unknown as SessionEnvironment["snapshot"];

const envOf = (
  detail: SessionEnvironment["detail"] = "standard",
): SessionEnvironment => ({
  snapshot: SNAPSHOT,
  detail,
  strings: { systemLine: "S", toolSentence: "", firstMessageBlock: "" },
});

const user = (id: string, content: string, contextItems: any[] = []) =>
  ({ message: { id, role: "user", content }, contextItems }) as ChatHistoryItem;
const answer = (id: string, content: string) =>
  ({
    message: { id, role: "assistant", content },
    contextItems: [],
  }) as ChatHistoryItem;
const placeholder = () => answer("p", "");

const editorParts = (active: string) => ({
  key: `Active file: ${active}`,
  header: "Editor state when this message was sent (H):",
  lines: [`Active file: ${active}`],
  empty: false,
});

function harness(environment: SessionEnvironment | null = envOf()) {
  const base = getEmptyRootState();
  let state: RootState = {
    ...base,
    config: {
      ...base.config,
      config: {
        ...base.config.config,
        tools: [readFileTool, runTerminalCommandTool],
        selectedModelByRole: {
          ...base.config.config.selectedModelByRole,
          chat: model,
        },
      },
    },
    session: {
      ...base.session,
      id: "s1",
      mode: "agent",
      environment: environment ?? undefined,
    },
  };
  let reply: TurnContextAnswer = { editor: editorParts("src/a.ts") };
  const request = vi.fn(async (_type: string, _data: unknown) => ({
    status: "success",
    content: reply,
  }));
  const dispatch = vi.fn((action: { type: string; payload: unknown }) => {
    if (action.type === "session/setSessionEnvironment") {
      state = {
        ...state,
        session: { ...state.session, environment: action.payload as never },
      };
    }
    return action;
  });
  return {
    request,
    get state() {
      return state;
    },
    setHistory(history: ChatHistoryItem[]) {
      state = {
        ...state,
        session: { ...state.session, history: history as never },
      };
    },
    reply(next: TurnContextAnswer) {
      reply = next;
    },
    record(now = 0) {
      return recordTurnContext(
        () => state,
        dispatch as never,
        { request } as never,
        now,
      );
    },
    /** The messages the next request sends: what the model sees. */
    sent() {
      return buildChatRequest(state).messages.map((m) => ({
        role: m.role,
        text:
          typeof m.content === "string"
            ? m.content
            : (m.content as Array<{ text?: string }>)
                .map((p) => p.text ?? "")
                .join(""),
      }));
    },
  };
}

beforeEach(() => resetTurnContextMemory());

describe("freshUserItem: a message the person typed, with nothing after it", () => {
  it("finds it behind the empty answer placeholder", () => {
    const u = user("u1", "hi");
    expect(freshUserItem([u, placeholder()])).toBe(u);
  });

  it("nothing after a tool call or its result, or once the answer has text", () => {
    const call = {
      message: {
        role: "assistant",
        content: "",
        toolCalls: [{ id: "t1", type: "function", function: { name: "x" } }],
      },
      contextItems: [],
    } as unknown as ChatHistoryItem;
    const result = {
      message: { role: "tool", content: "ok", toolCallId: "t1" },
      contextItems: [],
    } as unknown as ChatHistoryItem;
    expect(freshUserItem([user("u1", "hi"), call])).toBeUndefined();
    expect(
      freshUserItem([user("u1", "hi"), call, result, placeholder()]),
    ).toBeUndefined();
    expect(freshUserItem([user("u1", "hi"), answer("a", "done")])).toBe(
      undefined,
    );
  });

  it("the agent's own nudge is not the person's message", async () => {
    const { LEAKED_CALL_NUDGE } = await import("core/util/turnEnd");
    expect(
      freshUserItem([user("n", LEAKED_CALL_NUDGE), placeholder()]),
    ).toBeUndefined();
  });
});

describe("recordTurnContext: the editor block on the newest user message only", () => {
  it("the first message gets the block, at the end of that message and nowhere else", async () => {
    const h = harness();
    h.setHistory([user("u1", "fix it"), placeholder()]);
    expect(await h.record()).toBe(true);
    expect(h.request).toHaveBeenCalledWith("environment/turnContext", {
      environment: expect.objectContaining({ detail: "standard" }),
      attached: [],
    });
    const users = h.sent().filter((m) => m.role === "user");
    expect(users).toHaveLength(1);
    expect(users[0].text).toBe(
      'fix it\n\n<context name="editor">\nEditor state when this message was sent (H):\nActive file: src/a.ts\n</context>',
    );
  });

  it("unchanged: the next message carries nothing; changed: exactly one new block, earlier bytes the same", async () => {
    const h = harness();
    h.setHistory([user("u1", "one"), placeholder()]);
    await h.record();
    const first = h.sent();
    h.setHistory([
      user("u1", "one"),
      answer("a1", "ok"),
      user("u2", "two"),
      placeholder(),
    ]);
    expect(await h.record()).toBe(false);
    const second = h.sent();
    expect(second.at(-1)?.text).toBe("two");
    expect(second.slice(0, first.length - 1)).toEqual(first.slice(0, -1));
    h.reply({ editor: editorParts("src/b.ts") });
    h.setHistory([
      ...h.state.session.history.slice(0, 3),
      answer("a2", "ok"),
      user("u3", "three"),
      placeholder(),
    ]);
    expect(await h.record()).toBe(true);
    const third = h.sent();
    const blocks = third
      .map((m) => m.text.split('<context name="editor">').length - 1)
      .reduce((a, b) => a + b, 0);
    expect(blocks).toBe(2);
    expect(third.at(-1)?.text).toContain("Active file: src/b.ts");
    expect(third.slice(0, second.length - 1)).toEqual(second.slice(0, -1));
  });

  it("never on a request that continues after a tool call", async () => {
    const h = harness();
    const call = {
      message: {
        id: "a1",
        role: "assistant",
        content: "",
        toolCalls: [{ id: "t1", type: "function", function: { name: "x" } }],
      },
      contextItems: [],
      toolCallStates: [{ toolCallId: "t1", status: "done" }],
    } as unknown as ChatHistoryItem;
    h.setHistory([user("u1", "go"), call]);
    expect(await h.record()).toBe(false);
    expect(h.request).not.toHaveBeenCalled();
  });

  it("a retry of the same message keeps its block; an edited message gets the state now", async () => {
    const h = harness();
    h.setHistory([user("u1", "one"), placeholder()]);
    await h.record();
    h.reply({ editor: editorParts("src/b.ts") });
    expect(await h.record()).toBe(false);
    expect(h.sent().at(-1)?.text).toContain("src/a.ts");
    // Edited and sent again: the history item gets a new message id
    h.setHistory([user("u1-edited", "one, edited"), placeholder()]);
    expect(await h.record()).toBe(true);
    const last = h.sent().at(-1)!.text;
    expect(last).toContain("src/b.ts");
    expect(last).not.toContain("src/a.ts");
  });

  it("a resumed session (or a reloaded window) tells the whole state once again", async () => {
    const h = harness();
    h.setHistory([user("u1", "one"), placeholder()]);
    await h.record();
    resetTurnContextMemory();
    h.setHistory([
      user("u1", "one"),
      answer("a1", "ok"),
      user("u2", "two"),
      placeholder(),
    ]);
    expect(await h.record()).toBe(true);
    expect(h.sent().at(-1)?.text).toContain("Active file: src/a.ts");
  });

  it("after a compaction the whole state is told again", async () => {
    const h = harness();
    h.setHistory([user("u1", "one"), placeholder()]);
    await h.record();
    h.setHistory([
      user("u1", "one"),
      { ...answer("a1", "ok"), conversationSummary: "summary" },
      user("u2", "two"),
      placeholder(),
    ]);
    expect(await h.record()).toBe(true);
    const users = h.sent().filter((m) => m.role === "user");
    expect(users.at(-1)?.text).toContain("Active file: src/a.ts");
  });

  it("names the files attached to the message, and lists only this session's commands", async () => {
    const h = harness();
    h.reply({
      commands: [
        {
          id: "cmd-1",
          toolCallId: "mine",
          command: "npm run dev",
          startedAt: 0,
        },
        {
          id: "cmd-2",
          toolCallId: "other-session",
          command: "x",
          startedAt: 0,
        },
      ],
    });
    const call = {
      message: {
        id: "a0",
        role: "assistant",
        content: "",
        toolCalls: [
          {
            id: "mine",
            type: "function",
            function: { name: "run_terminal_command" },
          },
        ],
      },
      contextItems: [],
    } as unknown as ChatHistoryItem;
    const result = {
      message: { role: "tool", content: "started", toolCallId: "mine" },
      contextItems: [],
    } as unknown as ChatHistoryItem;
    h.setHistory([
      user("u0", "start it"),
      call,
      result,
      answer("a1", "started"),
      user("u1", "now", [
        {
          id: { providerTitle: "file", itemId: "1" },
          uri: { type: "file", value: "file:///home/u/app/a.ts" },
          name: "a.ts",
          description: "",
          content: "...",
        },
      ]),
      placeholder(),
    ]);
    expect(await h.record(6 * 60_000)).toBe(true);
    expect(h.request.mock.calls[0][1]).toEqual(
      expect.objectContaining({ attached: ["file:///home/u/app/a.ts"] }),
    );
    const last = h.sent().at(-1)!.text;
    expect(last).toContain("`npm run dev` (started 6 minutes ago, id cmd-1)");
    expect(last).not.toContain("cmd-2");
  });

  it("minimal, the rollback switch and no environment: core is not asked, nothing is added", async () => {
    for (const h of [harness(envOf("minimal")), harness(null)]) {
      h.setHistory([user("u1", "one"), placeholder()]);
      expect(await h.record()).toBe(false);
      expect(h.request).not.toHaveBeenCalled();
    }
    const off = harness();
    off.setHistory([user("u1", "one"), placeholder()]);
    const state = off.state;
    const offState = {
      ...state,
      session: {
        ...state.session,
        environmentOff: "CONTINUOUS_ENV_DISCLOSURE=legacy",
      },
    } as RootState;
    expect(
      await recordTurnContext(
        () => offState,
        vi.fn() as never,
        { request: off.request } as never,
      ),
    ).toBe(false);
    expect(off.request).not.toHaveBeenCalled();
  });
});

describe("needsTurnContext: decided without waiting", () => {
  it("only a fresh message with the disclosure on above minimal", () => {
    const on = harness();
    on.setHistory([user("u1", "one"), placeholder()]);
    expect(needsTurnContext(on.state)).toBe(true);
    on.setHistory([user("u1", "one"), answer("a1", "done")]);
    expect(needsTurnContext(on.state)).toBe(false);
    const minimal = harness(envOf("minimal"));
    minimal.setHistory([user("u1", "one"), placeholder()]);
    expect(needsTurnContext(minimal.state)).toBe(false);
    const none = harness(null);
    none.setHistory([user("u1", "one"), placeholder()]);
    expect(needsTurnContext(none.state)).toBe(false);
  });
});
