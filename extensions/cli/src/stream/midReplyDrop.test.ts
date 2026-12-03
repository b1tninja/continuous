import { interruptedToolCallResult } from "core/util/truncatedJson.js";
import { describe, expect, it, vi } from "vitest";

import {
  interruptToolCalls,
  isMidReplyDrop,
  midReplyDropNotice,
  newMidReplyDropState,
  recoverMidReplyDrop,
  type PartialToolCall,
} from "./midReplyDrop.js";

vi.mock("../util/logger.js", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const drop = () =>
  new Error(
    "The connection closed in the middle of the response, so the reply is incomplete. (Premature close)",
  );

const call = (
  name: string,
  argumentsStr: string,
  args: unknown = {},
): PartialToolCall => ({ name, argumentsStr, arguments: args });

describe("isMidReplyDrop", () => {
  it("recognises the retry layer's message", () => {
    expect(isMidReplyDrop(drop())).toBe(true);
  });

  it("leaves other failures alone", () => {
    expect(isMidReplyDrop(new Error("401 Unauthorized"))).toBe(false);
    expect(isMidReplyDrop(new Error("Context length exceeded"))).toBe(false);
    expect(isMidReplyDrop(new Error("premature close"))).toBe(false);
    expect(isMidReplyDrop("in the middle of the response")).toBe(false);
  });

  it("leaves aborts and stalls alone", () => {
    const aborted = drop();
    aborted.name = "AbortError";
    const stalled = drop();
    stalled.name = "StreamStalledError";
    expect(isMidReplyDrop(aborted)).toBe(false);
    expect(isMidReplyDrop(stalled)).toBe(false);
  });
});

describe("interruptToolCalls", () => {
  it("answers every named call as interrupted, complete or not", () => {
    const whole = call("Read", '{"filepath":"a.ts"}', { filepath: "a.ts" });
    const cut = call("Write", '{"filepath":"b.ts","content":"abc');
    const out = interruptToolCalls([whole, cut]);
    expect(out).toEqual([whole, cut]);
    expect(whole.unparsedArguments).toBe(interruptedToolCallResult("Read"));
    expect(cut.unparsedArguments).toBe(interruptedToolCallResult("Write"));
    expect(whole.arguments).toEqual({});
    expect(cut.arguments).toEqual({});
  });

  it("keeps the text that arrived", () => {
    const cut = call("Write", '{"filepath":"b');
    interruptToolCalls([cut]);
    expect(cut.argumentsStr).toBe('{"filepath":"b');
  });

  it("skips a call that never got a name", () => {
    const nameless = call("", '{"a":');
    expect(interruptToolCalls([nameless])).toEqual([]);
    expect(nameless.unparsedArguments).toBeUndefined();
  });
});

describe("midReplyDropNotice", () => {
  it("counts the calls", () => {
    expect(midReplyDropNotice(1)).toContain("1 tool call from it was not run");
    expect(midReplyDropNotice(3)).toContain(
      "3 tool calls from it were not run",
    );
  });
});

describe("recoverMidReplyDrop", () => {
  const partial = (calls: PartialToolCall[]) => ({
    content: "Let me look",
    toolCalls: calls,
    usage: { prompt_tokens: 5 },
  });

  it("hands back the partial reply to carry on with", () => {
    const state = newMidReplyDropState();
    const status = vi.fn();
    const result = recoverMidReplyDrop(
      drop(),
      partial([call("Read", '{"filepath":"a"')]),
      state,
      { onStatusMessage: status },
    );
    expect(result.shouldContinue).toBe(true);
    expect(result.content).toBe("Let me look");
    expect(result.finalContent).toBe("Let me look");
    expect(result.usage).toEqual({ prompt_tokens: 5 });
    expect(result.toolCalls).toHaveLength(1);
    expect(result.toolCalls[0].unparsedArguments).toBe(
      interruptedToolCallResult("Read"),
    );
    expect(state.recovered).toBe(true);
    expect(status).toHaveBeenCalledTimes(1);
    expect(status.mock.calls[0][0]).toContain("connection closed");
  });

  it("prints the notice when nobody has a status line", () => {
    const print = vi.fn();
    recoverMidReplyDrop(
      drop(),
      partial([call("Read", "{")]),
      newMidReplyDropState(),
      undefined,
      print,
    );
    expect(print).toHaveBeenCalledTimes(1);
  });

  it("recovers once per turn: the second drop is thrown", () => {
    const state = newMidReplyDropState();
    const first = drop();
    recoverMidReplyDrop(
      first,
      partial([call("Read", "{")]),
      state,
      undefined,
      () => {},
    );
    const second = drop();
    const again = partial([call("Read", "{")]);
    expect(() =>
      recoverMidReplyDrop(second, again, state, undefined, () => {}),
    ).toThrow(second);
    expect(again.toolCalls[0].unparsedArguments).toBeUndefined();
  });

  it("throws any other error and does not spend the recovery", () => {
    const state = newMidReplyDropState();
    const other = new Error("401 Unauthorized");
    expect(() =>
      recoverMidReplyDrop(
        other,
        partial([call("Read", "{")]),
        state,
        undefined,
      ),
    ).toThrow(other);
    expect(state.recovered).toBe(false);
  });

  it("throws when there is no recovery state, as in a compaction", () => {
    const error = drop();
    expect(() =>
      recoverMidReplyDrop(
        error,
        partial([call("Read", "{")]),
        undefined,
        undefined,
      ),
    ).toThrow(error);
  });

  it("throws a drop that held no tool call, and does not spend the recovery", () => {
    const state = newMidReplyDropState();
    const error = drop();
    expect(() =>
      recoverMidReplyDrop(error, partial([]), state, undefined),
    ).toThrow(error);
    expect(() =>
      recoverMidReplyDrop(error, partial([call("", "{")]), state, undefined),
    ).toThrow(error);
    expect(state.recovered).toBe(false);
  });
});
