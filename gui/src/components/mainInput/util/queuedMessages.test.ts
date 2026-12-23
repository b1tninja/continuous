import { describe, expect, it } from "vitest";
import {
  mergeQueuedMessages,
  queuedMessagePreview,
  queuedMessagesToSend,
} from "./queuedMessages";

const doc = (...texts: string[]) => ({
  type: "doc",
  content: texts.map((text) => ({
    type: "paragraph",
    content: [{ type: "text", text }],
  })),
});

describe("mergeQueuedMessages", () => {
  it("returns nothing for an empty queue and a single message unchanged", () => {
    expect(mergeQueuedMessages([])).toBeUndefined();
    const one = {
      editorState: doc("a"),
      modifiers: { useCodebase: false, noContext: false },
    };
    expect(mergeQueuedMessages([one])).toBe(one);
  });

  it("joins messages in order and keeps the last modifiers", () => {
    const merged = mergeQueuedMessages([
      {
        editorState: doc("first"),
        modifiers: { useCodebase: false, noContext: false },
      },
      {
        editorState: doc("second", "third"),
        modifiers: { useCodebase: true, noContext: false },
      },
    ]);
    expect(merged?.editorState).toEqual(doc("first", "second", "third"));
    expect(merged?.modifiers).toEqual({ useCodebase: true, noContext: false });
  });
});

describe("queuedMessagePreview", () => {
  it("flattens paragraphs, mentions and images to one line", () => {
    expect(
      queuedMessagePreview({
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              { type: "text", text: "Also check" },
              { type: "mention", attrs: { id: "x", label: "README.md" } },
            ],
          },
          { type: "paragraph", content: [{ type: "image", attrs: {} }] },
          { type: "paragraph", content: [{ type: "text", text: "thanks" }] },
        ],
      }),
    ).toBe("Also check@README.md [image] thanks");
  });
});

describe("queuedMessagesToSend", () => {
  const q = (id: string, loopAnswerId?: string) => ({ id, loopAnswerId });

  it("sends nothing from an empty queue", () => {
    expect(queuedMessagesToSend([])).toEqual([]);
    expect(queuedMessagesToSend([], ["a"])).toEqual([]);
  });

  it("sends only the first message at a turn end", () => {
    expect(queuedMessagesToSend([q("a"), q("b"), q("c")])).toEqual([q("a")]);
    expect(queuedMessagesToSend([q("a")])).toEqual([q("a")]);
  });

  it("never sends a loop answer as a turn of its own", () => {
    expect(queuedMessagesToSend([q("x", "ans"), q("b"), q("c")])).toEqual([
      q("b"),
    ]);
    expect(queuedMessagesToSend([q("x", "ans")])).toEqual([]);
  });

  it("sends exactly the chosen messages, in queue order", () => {
    const queue = [q("a"), q("b"), q("c")];
    expect(queuedMessagesToSend(queue, ["c", "a"])).toEqual([q("a"), q("c")]);
    expect(queuedMessagesToSend(queue, ["zzz"])).toEqual([]);
    expect(queuedMessagesToSend([q("x", "ans"), q("b")], ["x", "b"])).toEqual([
      q("b"),
    ]);
  });

  it("keeps the order of the queue when it was reordered", () => {
    expect(queuedMessagesToSend([q("c"), q("a"), q("b")])).toEqual([q("c")]);
  });
});
