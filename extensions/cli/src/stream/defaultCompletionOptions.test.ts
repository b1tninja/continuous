import { describe, expect, it } from "vitest";

import { getDefaultCompletionOptions } from "./streamChatResponse.types.js";

// A request to a local OpenAI-compatible server must carry no output cap the
// person did not set (settings row ST23): the server's own limit applies.
describe("getDefaultCompletionOptions", () => {
  it("sends no max_tokens when no cap is known", () => {
    const body = JSON.parse(JSON.stringify(getDefaultCompletionOptions({})));
    expect("max_tokens" in body).toBe(false);
  });

  it("sends no max_tokens when the model has no completion options", () => {
    expect(getDefaultCompletionOptions(undefined)).toEqual({});
  });

  it("sends the cap the person set", () => {
    expect(getDefaultCompletionOptions({ maxTokens: 2048 }).max_tokens).toBe(
      2048,
    );
  });
});
