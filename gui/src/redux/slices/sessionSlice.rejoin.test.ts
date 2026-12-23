import type { ChatMessage } from "core";
import { describe, expect, it } from "vitest";
import {
  ChatHistoryItemWithMessageId,
  sessionSlice,
  streamUpdate,
} from "./sessionSlice";

type State = ReturnType<typeof sessionSlice.reducer>;

const start = (id: string, name: string): ChatMessage => ({
  role: "assistant",
  content: "",
  toolCalls: [{ id, type: "function", function: { name, arguments: "" } }],
});
const frag = (id: string, args: string): ChatMessage => ({
  role: "assistant",
  content: "",
  toolCalls: [
    { id, type: "function", function: { name: undefined, arguments: args } },
  ],
});
const think = (text: string): ChatMessage => ({
  role: "thinking",
  content: text,
});
const toolResult = (toolCallId: string): ChatMessage => ({
  role: "tool",
  content: "done",
  toolCallId,
});

function replay(chunks: ChatMessage[]) {
  let state = {
    ...sessionSlice.getInitialState(),
    history: [
      { message: { role: "user", content: "go", id: "u1" }, contextItems: [] },
    ] as ChatHistoryItemWithMessageId[],
    isStreaming: true,
  } as State;
  for (const chunk of chunks) {
    state = sessionSlice.reducer(state, streamUpdate([chunk]));
  }
  return state.history.flatMap((item) =>
    (item.toolCallStates ?? []).map((s) => ({
      id: s.toolCallId,
      name: s.toolCall.function.name,
      args: s.toolCall.function.arguments,
      status: s.status,
    })),
  );
}

const ARGS = '{"command": "x", "cwd": "k"}';

describe("a fragment with an id and no name", () => {
  // Seen in a real session: a tool result was written between a call's start
  // and its argument fragments, so the fragments opened a call with no name
  // and the call itself kept no arguments.
  it("rejoins its call across a tool result written in between", () => {
    const calls = replay([
      start("A", "run"),
      toolResult("Z"),
      frag("A", ARGS.slice(0, 9)),
      frag("A", ARGS.slice(9)),
    ]);
    expect(calls).toEqual([
      { id: "A", name: "run", args: ARGS, status: "generating" },
    ]);
  });

  it("rejoins its call across reasoning and a tool result", () => {
    const calls = replay([
      start("A", "run"),
      think("hm"),
      toolResult("Z"),
      frag("A", ARGS),
    ]);
    expect(calls).toEqual([
      { id: "A", name: "run", args: ARGS, status: "generating" },
    ]);
  });

  it("keeps two calls apart by id", () => {
    const calls = replay([
      start("A", "run"),
      start("B", "ls"),
      toolResult("Z"),
      frag("A", '{"a": 1}'),
      frag("B", '{"b": 2}'),
    ]);
    expect(calls).toEqual([
      { id: "A", name: "run", args: '{"a": 1}', status: "generating" },
      { id: "B", name: "ls", args: '{"b": 2}', status: "generating" },
    ]);
  });

  it("does not search past the person's last message", () => {
    let state = {
      ...sessionSlice.getInitialState(),
      history: [
        {
          message: { role: "user", content: "go", id: "u1" },
          contextItems: [],
        },
      ] as ChatHistoryItemWithMessageId[],
      isStreaming: true,
    } as State;
    state = sessionSlice.reducer(state, streamUpdate([start("A", "run")]));
    state = {
      ...state,
      history: [
        ...state.history,
        {
          message: { role: "user", content: "next", id: "u2" },
          contextItems: [],
        } as ChatHistoryItemWithMessageId,
      ],
    };
    state = sessionSlice.reducer(state, streamUpdate([frag("A", ARGS)]));
    const [first] = state.history.flatMap((i) => i.toolCallStates ?? []);
    expect(first.toolCall.function.arguments).toBe("");
  });
});
