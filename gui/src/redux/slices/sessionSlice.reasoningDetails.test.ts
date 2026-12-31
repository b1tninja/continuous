/**
 * Reasoning blocks through the real reducer: the sequence a provider produced
 * is the sequence that is stored, and so the one that is sent back.
 */
import type { ChatMessage } from "core";
import { describe, expect, it } from "vitest";
import { createMockStore, getEmptyRootState } from "../../util/test/mockStore";
import type { RootState } from "../store";
import { streamUpdate } from "./sessionSlice";

const start = () => {
  const state = getEmptyRootState();
  state.session.history = [
    { message: { id: "u1", role: "user", content: "hi" }, contextItems: [] },
    { message: { id: "a1", role: "assistant", content: "" }, contextItems: [] },
  ] as RootState["session"]["history"];
  return createMockStore(state);
};

const thinking = (content: string, details: object[]): ChatMessage =>
  ({ role: "thinking", content, reasoning_details: details }) as ChatMessage;

const stored = (store: ReturnType<typeof start>) =>
  (store.getState() as RootState).session.history.filter(
    (h) => h.message.role === "thinking",
  );

describe("reasoning_details through streamUpdate", () => {
  it("stores one signed block once: text and signature are not doubled by the first chunk", () => {
    const store = start();
    store.dispatch(
      streamUpdate([
        thinking("abc", [
          {
            type: "reasoning.text",
            text: "abc",
            signature: "SIG1",
            id: "r1",
            index: 0,
          },
        ]),
      ]),
    );
    expect(stored(store)).toHaveLength(1);
    expect((stored(store)[0].message as any).reasoning_details).toEqual([
      {
        type: "reasoning.text",
        text: "abc",
        signature: "SIG1",
        id: "r1",
        index: 0,
      },
    ]);
  });

  it("joins the fragments of one block across chunks without repeating the first", () => {
    const store = start();
    store.dispatch(
      streamUpdate([
        thinking("ab", [
          { type: "reasoning.text", text: "ab", id: "r1", index: 0 },
        ]),
      ]),
    );
    store.dispatch(
      streamUpdate([
        thinking("cd", [
          {
            type: "reasoning.text",
            text: "cd",
            signature: "SIG1",
            id: "r1",
            index: 0,
          },
        ]),
      ]),
    );
    expect((stored(store)[0].message as any).reasoning_details).toEqual([
      {
        type: "reasoning.text",
        text: "abcd",
        signature: "SIG1",
        id: "r1",
        index: 0,
      },
    ]);
    expect(stored(store)[0].message.content).toBe("abcd");
  });

  it("keeps a text, an encrypted and a text block as three blocks, in order, each with its own signature", () => {
    const store = start();
    store.dispatch(
      streamUpdate([
        thinking("A", [
          {
            type: "reasoning.text",
            text: "A",
            signature: "S0",
            id: "r0",
            index: 0,
          },
        ]),
      ]),
    );
    store.dispatch(
      streamUpdate([
        thinking("", [
          {
            type: "reasoning.encrypted",
            data: "ENC",
            id: "e1",
            index: 1,
            format: "f",
          },
        ]),
      ]),
    );
    store.dispatch(
      streamUpdate([
        thinking("B", [
          {
            type: "reasoning.text",
            text: "B",
            signature: "S2",
            id: "r2",
            index: 2,
          },
        ]),
      ]),
    );
    expect((stored(store)[0].message as any).reasoning_details).toEqual([
      {
        type: "reasoning.text",
        text: "A",
        signature: "S0",
        id: "r0",
        index: 0,
      },
      {
        type: "reasoning.encrypted",
        data: "ENC",
        id: "e1",
        index: 1,
        format: "f",
      },
      {
        type: "reasoning.text",
        text: "B",
        signature: "S2",
        id: "r2",
        index: 2,
      },
    ]);
  });

  it("keeps a Claude reply's redacted block and signature as they arrive", () => {
    const store = start();
    store.dispatch(
      streamUpdate([
        thinking("", [{ type: "reasoning.encrypted", data: "REDACTED" }]),
      ]),
    );
    store.dispatch(
      streamUpdate([
        thinking("thought", [{ type: "reasoning.text", text: "thought" }]),
      ]),
    );
    expect((stored(store)[0].message as any).reasoning_details).toEqual([
      { type: "reasoning.encrypted", data: "REDACTED" },
      { type: "reasoning.text", text: "thought" },
    ]);
  });

  it("does not hand the chunk's own array to the stored message", () => {
    const store = start();
    const details = [{ type: "reasoning.text", text: "abc", signature: "S" }];
    store.dispatch(streamUpdate([thinking("abc", details)]));
    const kept = (stored(store)[0].message as any).reasoning_details;
    expect(kept).toEqual(details);
    expect(kept).not.toBe(details);
  });

  it("stores no reasoning_details for a thinking chunk that has none", () => {
    const store = start();
    store.dispatch(
      streamUpdate([{ role: "thinking", content: "plain" } as ChatMessage]),
    );
    expect(stored(store)[0].message.content).toBe("plain");
    expect("reasoning_details" in stored(store)[0].message).toBe(false);
  });
});
