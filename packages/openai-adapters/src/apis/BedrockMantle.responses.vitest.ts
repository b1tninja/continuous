import { afterEach, describe, expect, it, vi } from "vitest";
import { BedrockMantleApi, resetLearnedMantleQuirks } from "./BedrockMantle.js";
import { OpenAIApi } from "./OpenAI.js";
import { capTokenLimits } from "./wholeTokenLimits.js";

const DAYBREAK = "openai.gpt-daybreak-blue-5.6-sol";
const signal = new AbortController().signal;

const make = (config: any = {}) =>
  new BedrockMantleApi({
    provider: "bedrock-mantle",
    apiKey: "k",
    env: { region: "us-east-2" },
    ...config,
  } as any) as any;

const tool = {
  type: "function",
  function: { name: "read_file", parameters: { type: "object" } },
};
const chatBody = (extra: any = {}) =>
  ({
    model: DAYBREAK,
    messages: [
      { role: "system", content: "You are an agent." },
      { role: "user", content: "go" },
    ],
    max_tokens: 3554.64,
    tools: [tool],
    stream: false,
    ...extra,
  }) as any;

const functionCallResponse = {
  id: "resp_1",
  created_at: 1,
  model: DAYBREAK,
  status: "completed",
  output: [
    {
      type: "function_call",
      call_id: "call_1",
      id: "fc_1",
      name: "read_file",
      arguments: "{}",
    },
  ],
  usage: { input_tokens: 5, output_tokens: 2, total_tokens: 7 },
};

afterEach(() => {
  vi.restoreAllMocks();
  resetLearnedMantleQuirks();
});

describe("capTokenLimits", () => {
  it("lowers a limit above the ceiling, on every limit field", () => {
    expect(
      capTokenLimits(
        { max_tokens: 9, max_completion_tokens: 12, max_output_tokens: 20 },
        10,
      ),
    ).toEqual({
      max_tokens: 9,
      max_completion_tokens: 10,
      max_output_tokens: 10,
    });
  });
  it("never raises a limit and never adds a field", () => {
    expect(capTokenLimits({ max_tokens: 5 }, 10)).toEqual({ max_tokens: 5 });
    expect(capTokenLimits({}, 10)).toEqual({});
  });
  it("is the same object, untouched, with no ceiling", () => {
    const body = { max_tokens: 99 };
    expect(capTokenLimits(body, undefined)).toBe(body);
    expect(body.max_tokens).toBe(99);
  });
  it("leaves a boundary value as it is", () => {
    expect(capTokenLimits({ max_tokens: 10 }, 10)).toEqual({ max_tokens: 10 });
  });
});

describe("Responses API for Mantle (opt-in)", () => {
  it("is off by default, and off when set false: Chat Completions as before", () => {
    expect(make().shouldUseResponsesEndpoint(DAYBREAK)).toBe(false);
    expect(
      make({ useResponsesApi: false }).shouldUseResponsesEndpoint(DAYBREAK),
    ).toBe(false);
  });

  it("is on only when useResponsesApi is true, for any model id", () => {
    const api = make({ useResponsesApi: true });
    expect(api.shouldUseResponsesEndpoint(DAYBREAK)).toBe(true);
    expect(api.shouldUseResponsesEndpoint("openai.gpt-oss-120b")).toBe(true);
  });

  it("keeps the requested reasoning effort, which the OpenAI name rule would drop", () => {
    const api = make({ useResponsesApi: true });
    expect(
      api.withResponsesEffort(chatBody({ reasoning_effort: "medium" }))
        .reasoning_effort,
    ).toBe("medium");
    expect(
      api.withResponsesEffort(chatBody({ reasoning_effort: "none" }))
        .reasoning_effort,
    ).toBe("none");
  });

  it("takes the effort from the config's extra body fields when the body has none", () => {
    const api = make({
      useResponsesApi: true,
      requestOptions: { extraBodyProperties: { reasoning_effort: "low" } },
    });
    expect(api.withResponsesEffort(chatBody()).reasoning_effort).toBe("low");
  });

  it("leaves the effort unset when nobody asked, so the model's default stands", () => {
    const api = make({ useResponsesApi: true });
    expect("reasoning_effort" in api.withResponsesEffort(chatBody())).toBe(
      false,
    );
  });

  it("makes token limits whole numbers, as Chat Completions requests are", () => {
    const api = make({ useResponsesApi: true });
    expect(api.withResponsesEffort(chatBody()).max_tokens).toBe(3554);
  });

  it("caps the limit at the maximum the model said it takes", async () => {
    const api = make({ useResponsesApi: true });
    api.learn(DAYBREAK).maxOutputTokens = 1000;
    expect(
      api.withResponsesEffort(chatBody({ max_tokens: 100_000 })).max_tokens,
    ).toBe(1000);
  });

  it("does not store the request with the provider", () => {
    const api = make({ useResponsesApi: true });
    expect(api.withResponsesEffort(chatBody()).store).toBe(false);
    expect(
      api.withResponsesEffort(chatBody({ reasoning_effort: "low" })).store,
    ).toBe(false);
  });

  it("does not change the caller's body", () => {
    const api = make({ useResponsesApi: true });
    const original = chatBody({ reasoning_effort: "high" });
    api.withResponsesEffort(original);
    expect(original.max_tokens).toBe(3554.64);
    expect(original.reasoning_effort).toBe("high");
  });

  it("sends /responses with tools and reasoning together, and the call comes back as a tool call", async () => {
    const api = make({ useResponsesApi: true });
    const create = vi
      .spyOn(api.openai.responses, "create")
      .mockResolvedValue(functionCallResponse as any);
    const chat = vi.spyOn(api.openai.chat.completions, "create");

    const result = await api.chatCompletionNonStream(
      chatBody({ reasoning_effort: "low" }),
      signal,
    );

    expect(chat).not.toHaveBeenCalled();
    const sent = create.mock.calls[0][0] as any;
    expect(sent.reasoning.effort).toBe("low");
    expect(sent.tools).toHaveLength(1);
    expect(sent.tools[0]).toMatchObject({
      type: "function",
      name: "read_file",
    });
    expect(sent.max_output_tokens).toBe(3554);
    expect(sent.store).toBe(false);
    expect(result.choices[0].finish_reason).toBe("tool_calls");
    expect(result.choices[0].message.tool_calls?.[0]).toMatchObject({
      id: "call_1",
      function: { name: "read_file" },
    });
  });

  it("does not force reasoning off for tools, the way Chat Completions does", async () => {
    const api = make({ useResponsesApi: true });
    api.learn(DAYBREAK).toolsNeedReasoningOff = true;
    const create = vi
      .spyOn(api.openai.responses, "create")
      .mockResolvedValue(functionCallResponse as any);
    await api.chatCompletionNonStream(
      chatBody({ reasoning_effort: "medium" }),
      signal,
    );
    expect((create.mock.calls[0][0] as any).reasoning.effort).toBe("medium");
  });

  it("moves to the other path prefix when /v1/responses is refused, and learns it", async () => {
    const api = make({ useResponsesApi: true });
    const responses = vi
      .spyOn(OpenAIApi.prototype, "responsesNonStream")
      .mockRejectedValueOnce(
        new Error(
          "400 The model 'openai.gpt-daybreak-blue-5.6-sol' does not support the '/v1/responses' API",
        ),
      )
      .mockResolvedValueOnce(functionCallResponse as any);
    const result = await api.chatCompletionNonStream(chatBody(), signal);
    expect(result.choices[0].finish_reason).toBe("tool_calls");
    expect(responses).toHaveBeenCalledTimes(2);
    expect(api.apiBase).toBe(
      "https://bedrock-mantle.us-east-2.api.aws/openai/v1/",
    );
    // A new adapter of the same region and model starts on the learned prefix
    expect(make({ useResponsesApi: true }).apiBase).toBe(
      "https://bedrock-mantle.us-east-2.api.aws/v1/",
    );
    responses.mockResolvedValueOnce(functionCallResponse as any);
    const fresh = make({ useResponsesApi: true });
    await fresh.chatCompletionNonStream(chatBody(), signal);
    expect(fresh.apiBase).toBe(
      "https://bedrock-mantle.us-east-2.api.aws/openai/v1/",
    );
  });

  it("gives up when neither prefix serves /responses", async () => {
    const api = make({ useResponsesApi: true });
    const responses = vi
      .spyOn(OpenAIApi.prototype, "responsesNonStream")
      .mockRejectedValue(
        new Error("400 The model 'x' does not support the '/v1/responses' API"),
      );
    await expect(
      api.chatCompletionNonStream(chatBody(), signal),
    ).rejects.toThrow(/does not support/);
    expect(responses.mock.calls.length).toBeLessThanOrEqual(3);
  });

  it("with the option off, still uses Chat Completions and forces reasoning off for tools", async () => {
    const api = make();
    api.learn(DAYBREAK).toolsNeedReasoningOff = true;
    const responses = vi.spyOn(api.openai.responses, "create");
    const chat = vi
      .spyOn(api.openai.chat.completions, "create")
      .mockResolvedValue({ id: "ok", choices: [] } as any);
    await api.chatCompletionNonStream(chatBody(), signal);
    expect(responses).not.toHaveBeenCalled();
    expect((chat.mock.calls[0][0] as any).reasoning_effort).toBe("none");
  });
});
