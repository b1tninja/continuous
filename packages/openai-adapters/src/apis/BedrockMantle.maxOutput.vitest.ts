import { afterEach, describe, expect, it, vi } from "vitest";
import { BedrockMantleApi, resetLearnedMantleQuirks } from "./BedrockMantle.js";
import { maxOutputLimitFromError } from "./bedrockMantleHelpers.js";
import { OpenAIApi } from "./OpenAI.js";

// Verbatim from Mantle (us-east-2, 2026-12-01)
const REFUSAL =
  "400 'max_completion_tokens' (100000000) exceeds model maximum (1050000)";
const DAYBREAK = "openai.gpt-daybreak-blue-5.6-sol";

const make = (config: any = {}) =>
  new BedrockMantleApi({
    provider: "bedrock-mantle",
    apiKey: "k",
    ...config,
  } as any) as any;
const body = (extra: any = {}) =>
  ({ model: DAYBREAK, messages: [], max_tokens: 100, ...extra }) as any;
const signal = new AbortController().signal;

afterEach(() => {
  vi.restoreAllMocks();
  resetLearnedMantleQuirks();
});

describe("maxOutputLimitFromError", () => {
  it("reads the model's maximum from its refusal", () => {
    expect(maxOutputLimitFromError(REFUSAL)).toBe(1050000);
    expect(
      maxOutputLimitFromError(
        "'max_tokens' (9,999,999) exceeds model maximum (128,000)",
      ),
    ).toBe(128000);
  });
  it("ignores other errors", () => {
    expect(maxOutputLimitFromError("")).toBeUndefined();
    expect(
      maxOutputLimitFromError("Your input exceeds the context window"),
    ).toBeUndefined();
    expect(
      maxOutputLimitFromError("Unsupported parameter: 'max_tokens'"),
    ).toBeUndefined();
  });
  it("ignores a maximum that is zero or not below the request", () => {
    expect(
      maxOutputLimitFromError("'max_tokens' (10) exceeds model maximum (0)"),
    ).toBeUndefined();
    expect(
      maxOutputLimitFromError("'max_tokens' (10) exceeds model maximum (10)"),
    ).toBeUndefined();
    expect(
      maxOutputLimitFromError("'max_tokens' (5) exceeds model maximum (10)"),
    ).toBeUndefined();
  });
});

describe("Mantle learns a model's output maximum", () => {
  it("retries once and caps what it sends from then on", async () => {
    const api = make();
    const spy = vi
      .spyOn(OpenAIApi.prototype, "chatCompletionNonStream")
      .mockRejectedValueOnce(new Error(REFUSAL))
      .mockResolvedValueOnce({ id: "ok" } as any);
    await expect(
      api.chatCompletionNonStream(body({ max_tokens: 100_000_000 }), signal),
    ).resolves.toEqual({ id: "ok" });
    expect(spy).toHaveBeenCalledTimes(2);
    expect(
      api.modifyChatBody(body({ max_tokens: 100_000_000 })).max_tokens,
    ).toBe(1050000);
  });

  it("never raises a request that is already under the maximum", async () => {
    const api = make();
    vi.spyOn(OpenAIApi.prototype, "chatCompletionNonStream")
      .mockRejectedValueOnce(new Error(REFUSAL))
      .mockResolvedValueOnce({ id: "ok" } as any);
    await api.chatCompletionNonStream(
      body({ max_tokens: 100_000_000 }),
      signal,
    );
    expect(api.modifyChatBody(body({ max_tokens: 4096 })).max_tokens).toBe(
      4096,
    );
  });

  it("caps the renamed parameter too", async () => {
    const api = make({ env: { maxTokensParam: "max_completion_tokens" } });
    vi.spyOn(OpenAIApi.prototype, "chatCompletionNonStream")
      .mockRejectedValueOnce(new Error(REFUSAL))
      .mockResolvedValueOnce({ id: "ok" } as any);
    await api.chatCompletionNonStream(
      body({ max_tokens: 100_000_000 }),
      signal,
    );
    const sent = api.modifyChatBody(body({ max_tokens: 100_000_000 }));
    expect(sent.max_completion_tokens).toBe(1050000);
    expect(sent.max_tokens).toBeUndefined();
  });

  it("keeps it for a new adapter of the same region and model only", async () => {
    vi.spyOn(OpenAIApi.prototype, "chatCompletionNonStream")
      .mockRejectedValueOnce(new Error(REFUSAL))
      .mockResolvedValueOnce({ id: "ok" } as any);
    await make().chatCompletionNonStream(
      body({ max_tokens: 100_000_000 }),
      signal,
    );
    expect(
      make().modifyChatBody(body({ max_tokens: 100_000_000 })).max_tokens,
    ).toBe(1050000);
    expect(
      make().modifyChatBody(
        body({ model: "openai.gpt-oss-120b", max_tokens: 100_000_000 }),
      ).max_tokens,
    ).toBe(100_000_000);
    expect(
      make({ env: { region: "us-east-2" } }).modifyChatBody(
        body({ max_tokens: 100_000_000 }),
      ).max_tokens,
    ).toBe(100_000_000);
  });

  it("does not loop when the same refusal comes back", async () => {
    const api = make();
    const spy = vi
      .spyOn(OpenAIApi.prototype, "chatCompletionNonStream")
      .mockRejectedValue(new Error(REFUSAL));
    await expect(
      api.chatCompletionNonStream(body({ max_tokens: 100_000_000 }), signal),
    ).rejects.toThrow(/exceeds model maximum/);
    expect(spy).toHaveBeenCalledTimes(2);
  });
});
