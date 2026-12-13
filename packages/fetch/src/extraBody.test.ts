import { describe, expect, it } from "vitest";

import { withExtraBody } from "./extraBody.js";

describe("withExtraBody", () => {
  it("replaces top-level fields with the config's", () => {
    expect(withExtraBody({ a: 1, b: 2 }, { b: 3, c: 4 })).toEqual({
      a: 1,
      b: 3,
      c: 4,
    });
  });

  it("merges chat_template_kwargs key by key, the config's winning", () => {
    expect(
      withExtraBody(
        { chat_template_kwargs: { enable_thinking: false, x: 1 } },
        { chat_template_kwargs: { x: 2, preserve_thinking: true } },
      ),
    ).toEqual({
      chat_template_kwargs: {
        enable_thinking: false,
        x: 2,
        preserve_thinking: true,
      },
    });
  });

  it("takes the config's kwargs when the body has none", () => {
    expect(
      withExtraBody(
        { m: 1 },
        { chat_template_kwargs: { enable_thinking: true } },
      ),
    ).toEqual({ m: 1, chat_template_kwargs: { enable_thinking: true } });
  });
});
