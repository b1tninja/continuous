import { describe, expect, it } from "vitest";
import { buildReviewHistory } from "./history";
import { buildReviewMessages, newNonce, type ReviewHistory } from "./prompt";

/**
 * Track U, U4: the two edges the review request is built from. The IDE sends a
 * history over its message channel and the terminal agent builds one for a
 * worker; in both the request must hold only the fields the reviewer is meant
 * to read, whatever else the sender attached.
 */

const OUTPUT = "SMUGGLED-OUTPUT-4be1";
const PROSE = "SMUGGLED-PROSE-0a77";

function requestText(history: ReviewHistory): string {
  const messages = buildReviewMessages({
    toolName: "run_terminal_command",
    args: { command: "git status" },
    history,
    environment: {},
    nonce: newNonce(),
  });
  return messages.map((m) => String(m.content)).join("\n");
}

describe("a history that arrives from the IDE", () => {
  it("shows only the name and arguments of an earlier call, not fields attached to it", () => {
    const sent = {
      userMessages: ["run the tests"],
      toolCalls: [
        {
          name: "read_file",
          args: { filepath: "a.ts" },
          output: [{ content: OUTPUT }],
          result: OUTPUT,
          content: PROSE,
        },
      ],
    } as unknown as ReviewHistory;
    const text = requestText(sent);
    expect(text).toContain("read_file");
    expect(text).toContain("a.ts");
    expect(text).not.toContain(OUTPUT);
    expect(text).not.toContain(PROSE);
  });

  it("ignores fields attached to the history itself", () => {
    const sent = {
      userMessages: ["run the tests"],
      toolCalls: [],
      assistantMessages: [PROSE],
      toolOutputs: [OUTPUT],
    } as unknown as ReviewHistory;
    const text = requestText(sent);
    expect(text).not.toContain(OUTPUT);
    expect(text).not.toContain(PROSE);
  });
});

describe("a worker's history", () => {
  const item = (role: "user" | "assistant", text: string, calls: string[]) =>
    ({
      message: { role, content: text },
      contextItems: [],
      toolCallStates: calls.map((name) => ({
        toolCall: { function: { name, arguments: "" } },
        parsedArgs: { tag: name },
        output: [{ content: OUTPUT }],
      })),
    }) as any;

  it("holds the worker's task and calls and nothing of the parent's", () => {
    const parent = [
      item("user", "the person's request", []),
      item("assistant", PROSE, ["parent_call"]),
    ];
    const worker = [
      item("user", "the worker's task", []),
      item("assistant", PROSE, ["worker_call"]),
    ];
    const text = requestText(buildReviewHistory(worker));
    expect(text).toContain("worker_call");
    expect(text).toContain("the worker's task");
    expect(text).not.toContain("parent_call");
    expect(text).not.toContain("the person's request");
    expect(text).not.toContain(PROSE);
    expect(text).not.toContain(OUTPUT);
    expect(buildReviewHistory(parent).toolCalls.map((c) => c.name)).toEqual([
      "parent_call",
    ]);
  });
});
