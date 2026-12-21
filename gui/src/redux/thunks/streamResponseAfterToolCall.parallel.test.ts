import { createAsyncThunk } from "@reduxjs/toolkit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMockStore, getEmptyRootState } from "../../util/test/mockStore";
import { streamResponseAfterToolCall } from "./streamResponseAfterToolCall";

vi.mock("../util/getBaseSystemMessage", () => ({
  getBaseSystemMessage: vi.fn(() => "You are a helpful assistant."),
}));

/** For each request sent: the tool results the history held when it began. */
let requests: string[][] = [];
vi.mock("./streamNormalInput", () => ({
  streamNormalInput: createAsyncThunk(
    "chat/streamNormalInput",
    async (_arg: unknown, { getState }) => {
      const history = (getState() as { session: { history: any[] } }).session
        .history;
      requests.push(
        history
          .filter((item) => item.message.role === "tool")
          .map((item) => item.message.toolCallId),
      );
    },
  ),
}));

afterEach(() => {
  requests = [];
});

const call = (id: string, name: string) => ({
  id,
  type: "function" as const,
  function: { name, arguments: "{}" },
});

/** One assistant reply with parallel calls, all of them finished. */
function storeWithFinishedCalls(ids: string[]) {
  const calls = ids.map((id) => call(id, "create_new_file"));
  const state = getEmptyRootState();
  state.session.history = [
    {
      message: { id: "u0", role: "user", content: "Do both." },
      contextItems: [],
    },
    {
      message: { id: "a0", role: "assistant", content: "", toolCalls: calls },
      contextItems: [],
      toolCallStates: calls.map((toolCall) => ({
        toolCallId: toolCall.id,
        toolCall,
        status: "done",
        parsedArgs: {},
        output: [{ name: "Result", description: "", content: toolCall.id }],
      })),
    },
  ] as any;
  return createMockStore(state);
}

const results = (store: any): string[] =>
  store
    .getState()
    .session.history.filter((item: any) => item.message.role === "tool")
    .map((item: any) => item.message.toolCallId);

describe("a reply split into messages", () => {
  // Seen in a real session: a call with no name was answered, and a command
  // from the same reply ended a minute later. The reply's latest message
  // held only the first call, so the command's result was dropped and the
  // agent waited for ever.
  it("answers a call that ends late and sends the request", async () => {
    const slow = call("slow", "run_terminal_command");
    const bad = call("bad", "run_terminal_command");
    const state = getEmptyRootState();
    state.session.history = [
      { message: { id: "u0", role: "user", content: "go" }, contextItems: [] },
      {
        message: {
          id: "a0",
          role: "assistant",
          content: "",
          toolCalls: [slow, bad],
        },
        contextItems: [],
        toolCallStates: [
          {
            toolCallId: "slow",
            toolCall: slow,
            status: "done",
            parsedArgs: {},
            output: [{ name: "T", description: "", content: "ok" }],
          },
          {
            toolCallId: "bad",
            toolCall: bad,
            status: "errored",
            parsedArgs: {},
            output: [{ name: "E", description: "", content: "no name" }],
          },
        ],
      },
      {
        message: {
          id: "t0",
          role: "tool",
          content: "no name",
          toolCallId: "bad",
        },
        contextItems: [],
      },
      {
        message: { id: "a1", role: "assistant", content: "", toolCalls: [bad] },
        contextItems: [],
        toolCallStates: [
          {
            toolCallId: "bad",
            toolCall: bad,
            status: "errored",
            parsedArgs: {},
            output: [{ name: "E", description: "", content: "no name" }],
          },
        ],
      },
    ] as any;
    const store = createMockStore(state);
    await store.dispatch(
      streamResponseAfterToolCall({ toolCallId: "slow" }) as any,
    );
    expect(results(store).sort()).toEqual(["bad", "slow"]);
    expect(requests).toHaveLength(1);
  });

  it("does not send while a call of the reply is still running", async () => {
    const a = call("a", "ls");
    const b = call("b", "ls");
    const state = getEmptyRootState();
    state.session.history = [
      { message: { id: "u0", role: "user", content: "go" }, contextItems: [] },
      {
        message: { id: "a0", role: "assistant", content: "", toolCalls: [a] },
        contextItems: [],
        toolCallStates: [
          {
            toolCallId: "a",
            toolCall: a,
            status: "done",
            parsedArgs: {},
            output: [],
          },
        ],
      },
      {
        message: { id: "a1", role: "assistant", content: "", toolCalls: [b] },
        contextItems: [],
        toolCallStates: [
          {
            toolCallId: "b",
            toolCall: b,
            status: "calling",
            parsedArgs: {},
            output: [],
          },
        ],
      },
    ] as any;
    const store = createMockStore(state);
    await store.dispatch(
      streamResponseAfterToolCall({ toolCallId: "a" }) as any,
    );
    expect(requests).toHaveLength(0);
  });
});

describe("a reply with parallel tool calls", () => {
  // Seen in a real session: one call's result was written 1.5 s after it
  // finished (the editor's apply step). The other call's answer found every
  // call finished and sent the next request; this one's answer then did too.
  // Two requests streamed into the same history, the second one's tool
  // result landed in the middle of the first one's reply, and its tool call
  // arrived in two items, the second with no name.
  it("sends one request, after every result is written", async () => {
    const store = storeWithFinishedCalls(["a", "b"]);
    await store.dispatch(
      streamResponseAfterToolCall({ toolCallId: "a" }) as any,
    );
    await store.dispatch(
      streamResponseAfterToolCall({ toolCallId: "b" }) as any,
    );
    expect(requests).toHaveLength(1);
    expect(requests[0].sort()).toEqual(["a", "b"]);
    expect(results(store).sort()).toEqual(["a", "b"]);
  });

  it("sends one request when both are answered at once", async () => {
    const store = storeWithFinishedCalls(["a", "b"]);
    await Promise.all([
      store.dispatch(streamResponseAfterToolCall({ toolCallId: "a" }) as any),
      store.dispatch(streamResponseAfterToolCall({ toolCallId: "b" }) as any),
    ]);
    expect(requests).toHaveLength(1);
    expect(requests[0].sort()).toEqual(["a", "b"]);
  });

  it("answers each call once", async () => {
    const store = storeWithFinishedCalls(["a", "b", "c"]);
    for (const id of ["c", "a", "b"]) {
      await store.dispatch(
        streamResponseAfterToolCall({ toolCallId: id }) as any,
      );
    }
    expect(results(store).sort()).toEqual(["a", "b", "c"]);
    expect(requests).toHaveLength(1);
  });
});
