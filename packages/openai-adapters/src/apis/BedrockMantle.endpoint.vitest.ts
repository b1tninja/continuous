import { afterEach, describe, expect, it, vi } from "vitest";
import { BedrockMantleApi, resetLearnedMantleQuirks } from "./BedrockMantle.js";
import { OpenAIApi } from "./OpenAI.js";

const REFUSAL =
  "400 'max_completion_tokens' (100000000) exceeds model maximum (1050000)";
const MODEL = "openai.gpt-daybreak-blue-5.6-sol";

const make = (config: any = {}) =>
  new BedrockMantleApi({
    provider: "bedrock-mantle",
    apiKey: "k",
    ...config,
  } as any) as any;
const body = (extra: any = {}) =>
  ({ model: MODEL, messages: [], max_tokens: 100, ...extra }) as any;
const signal = new AbortController().signal;

async function learnCap(api: any) {
  vi.spyOn(OpenAIApi.prototype, "chatCompletionNonStream")
    .mockRejectedValueOnce(new Error(REFUSAL))
    .mockResolvedValueOnce({ id: "ok" } as any);
  await api.chatCompletionNonStream(body({ max_tokens: 100_000_000 }), signal);
}
const capOf = (api: any) =>
  api.modifyChatBody(body({ max_tokens: 100_000_000 })).max_tokens;

afterEach(() => {
  vi.restoreAllMocks();
  resetLearnedMantleQuirks();
});

describe("Mantle quirks are kept per endpoint", () => {
  it("does not share a cap between the default endpoint and a custom apiBase", async () => {
    await learnCap(make());
    expect(capOf(make())).toBe(1050000);
    expect(capOf(make({ apiBase: "https://proxy.example.com/v1/" }))).toBe(
      100_000_000,
    );
  });

  it("does not share a cap between two different custom apiBases", async () => {
    await learnCap(make({ apiBase: "https://a.example.com/v1/" }));
    expect(capOf(make({ apiBase: "https://b.example.com/v1/" }))).toBe(
      100_000_000,
    );
    expect(capOf(make())).toBe(100_000_000);
  });

  it("shares a cap between adapters with the same apiBase, however it is written", async () => {
    await learnCap(make({ apiBase: "https://Proxy.Example.com/v1/" }));
    expect(capOf(make({ apiBase: "https://proxy.example.com/v1" }))).toBe(
      1050000,
    );
    expect(capOf(make({ apiBase: "https://proxy.example.com/v1///" }))).toBe(
      1050000,
    );
  });
});

describe("Mantle endpoint key for a base without a scheme", () => {
  it("shares a cap between scheme-less, https, and shouted spellings", async () => {
    await learnCap(make({ apiBase: "proxy.example.com/v1" }));
    for (const apiBase of [
      "https://proxy.example.com/v1",
      "HTTPS://Proxy.Example.com:443/v1/",
      "proxy.example.com/v1/?x=1",
    ]) {
      expect(capOf(make({ apiBase }))).toBe(1050000);
    }
  });

  it("keeps the path's case, so a different path or host is a different endpoint", async () => {
    await learnCap(make({ apiBase: "proxy.example.com/v1" }));
    for (const apiBase of [
      "proxy.example.com/V1",
      "https://proxy.example.com/v2",
      "https://other.example.com/v1",
    ]) {
      expect(capOf(make({ apiBase }))).toBe(100_000_000);
    }
    expect(capOf(make())).toBe(100_000_000);
  });

  it("keeps the default endpoint separate", async () => {
    await learnCap(make());
    expect(capOf(make({ apiBase: "proxy.example.com/v1" }))).toBe(100_000_000);
  });
});

describe("Mantle caps max_output_tokens too", () => {
  async function learned() {
    const api = make();
    await learnCap(api);
    return api;
  }

  it("lowers a value above the learned maximum", async () => {
    const api = await learned();
    const sent = api.modifyChatBody(
      body({ max_tokens: undefined, max_output_tokens: 100_000_000 }),
    );
    expect(sent.max_output_tokens).toBe(1050000);
  });

  it("leaves a value below the maximum alone", async () => {
    const api = await learned();
    const sent = api.modifyChatBody(
      body({ max_tokens: undefined, max_output_tokens: 4096 }),
    );
    expect(sent.max_output_tokens).toBe(4096);
  });

  it("does not add the field when it was not there", async () => {
    const api = await learned();
    const sent = api.modifyChatBody(body({ max_tokens: 100_000_000 }));
    expect("max_output_tokens" in sent).toBe(false);
  });
});
