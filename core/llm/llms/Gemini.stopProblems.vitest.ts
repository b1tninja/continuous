import { describe, expect, test } from "vitest";

import * as adapter from "../../../packages/openai-adapters/src/util/gemini-types.js";
import { ChatMessage } from "../../index.js";
import { geminiBlockedPrompt, geminiStopProblem } from "./gemini-types.js";
import Gemini from "./Gemini.js";

async function run(response: unknown) {
  const g: any = Object.create(Gemini.prototype);
  const out: ChatMessage[] = [];
  let error: Error | undefined;
  async function* lines() {
    yield JSON.stringify(response);
  }
  try {
    for await (const m of g.processGeminiResponse(lines())) out.push(m);
  } catch (e) {
    error = e as Error;
  }
  return { out, error };
}

describe("the native Gemini stream", () => {
  test.each([
    [{ candidates: [{ finishReason: "MALFORMED_FUNCTION_CALL" }] }, /parsed/],
    [{ candidates: [{ finishReason: "SAFETY" }] }, /flagged for safety/],
    [{ promptFeedback: { blockReason: "OTHER" } }, /blockReason OTHER/],
  ])("%o is an error, not an empty reply", async (response, message) => {
    const { out, error } = await run(response);
    expect(out).toEqual([]);
    expect(error?.message).toMatch(message);
  });

  test("keeps the text sent before the stop", async () => {
    const { out, error } = await run({
      candidates: [
        { content: { parts: [{ text: "par" }] }, finishReason: "RECITATION" },
      ],
    });
    expect(out).toHaveLength(1);
    expect(error?.message).toContain("RECITATION");
  });

  test.each(["STOP", "MAX_TOKENS"])("%s raises nothing", async (reason) => {
    const { error } = await run({ candidates: [{ finishReason: reason }] });
    expect(error).toBeUndefined();
  });
});

test("core and the adapter describe every stop alike", () => {
  for (const reason of [
    "STOP",
    "MAX_TOKENS",
    "SAFETY",
    "RECITATION",
    "BLOCKLIST",
    "PROHIBITED_CONTENT",
    "SPII",
    "MODEL_ARMOR",
    "ESCALATION",
    "JAILBREAK",
    "IMAGE_SAFETY",
    "IMAGE_PROHIBITED_CONTENT",
    "IMAGE_RECITATION",
    "MALFORMED_FUNCTION_CALL",
    "UNEXPECTED_TOOL_CALL",
    "TOO_MANY_TOOL_CALLS",
    "MALFORMED_RESPONSE",
    "MISSING_THOUGHT_SIGNATURE",
    "LANGUAGE",
    "OTHER",
    "NO_IMAGE",
    "IMAGE_OTHER",
    "PUP_LIMITED_DISABLED",
  ]) {
    expect(geminiStopProblem(reason, "m")).toEqual(
      adapter.geminiStopProblem(reason, "m"),
    );
    const blocked = { promptFeedback: { blockReason: reason } };
    expect(geminiBlockedPrompt(blocked)).toEqual(
      adapter.geminiBlockedPrompt(blocked),
    );
  }
});
