import { afterEach, describe, expect, it } from "vitest";
import { BedrockMantleApi, resetLearnedMantleQuirks } from "./BedrockMantle.js";

const make = (config: any = {}) =>
  new BedrockMantleApi({
    provider: "bedrock-mantle",
    apiKey: "bedrock-key",
    ...config,
  } as any) as any;

const body = (extra: any = {}) =>
  ({
    model: "openai.gpt-daybreak-blue-5.6-sol",
    messages: [],
    max_tokens: 100,
    ...extra,
  }) as any;

afterEach(() => resetLearnedMantleQuirks());

// Mantle: 400 "Failed to deserialize the JSON body into the target type:
// Invalid 'max_tokens': invalid type: floating point `3554.64`, expected i64"
describe("Mantle token limits are whole numbers", () => {
  it("a fractional cap is floored before it is sent", () => {
    expect(
      make().modifyChatBody(body({ max_tokens: 3554.64 })).max_tokens,
    ).toBe(3554);
  });

  it("the renamed parameter carries the whole number", () => {
    const api = make({ env: { maxTokensParam: "max_completion_tokens" } });
    const sent = api.modifyChatBody(body({ max_tokens: 3554.64 }));
    expect(sent.max_completion_tokens).toBe(3554);
    expect(sent.max_tokens).toBeUndefined();
    expect(JSON.stringify(sent)).not.toContain("3554.64");
  });

  it("a fractional max_completion_tokens sent the other way is floored too", () => {
    const api = make({ env: { maxTokensParam: "max_tokens" } });
    const sent = api.modifyChatBody(
      body({ max_tokens: undefined, max_completion_tokens: 99.9 }),
    );
    expect(sent.max_tokens).toBe(99);
  });

  it("an unset cap stays unset", () => {
    const sent = make().modifyChatBody(body({ max_tokens: undefined }));
    expect(sent.max_tokens).toBeUndefined();
    expect(sent.max_completion_tokens).toBeUndefined();
  });
});
