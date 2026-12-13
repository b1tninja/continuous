import fs from "node:fs";
import path from "node:path";

import { beforeEach, describe, expect, it } from "vitest";

import {
  resetPromptProgressSupport,
  resetStrataServers,
} from "./localServers.js";
import {
  engineOfAnswers,
  type ThinkingChoice,
  type ThinkingEngine,
  thinkingChoiceFromOptions,
  thinkingFieldsFor,
  thinkingFromLmStudio,
  thinkingFromOllamaShow,
  thinkingFromProps,
  withLocalThinking,
  withThinkingFields,
} from "./localThinking.js";

const fixture = (...parts: string[]) =>
  JSON.parse(
    fs.readFileSync(path.join(__dirname, "__fixtures__", ...parts), "utf8"),
  );

const STRATA_LEVELS = ["none", "low", "medium", "high"];
const BASALT_LEVELS = ["none", "low", "medium", "high", "max"];
const LLAMA_LEVELS = ["low", "medium", "high"];

/**
 * One row per server and choice: what the request carries. `{}` means
 * nothing is sent, so the server's own default holds.
 */
const ROWS: {
  engine: ThinkingEngine | undefined;
  choice: ThinkingChoice;
  levels?: string[];
  model?: string;
  thinks?: boolean;
  offOk?: boolean;
  want: Record<string, unknown>;
}[] = [
  // llama.cpp: the template's kwarg for off; a level only when /props lists it
  { engine: "llama.cpp", choice: "off", want: { enable_thinking: false } },
  {
    engine: "llama.cpp",
    choice: "off",
    levels: ["none", ...LLAMA_LEVELS],
    want: { enable_thinking: false, reasoning_effort: "none" },
  },
  { engine: "llama.cpp", choice: "high", want: {} },
  {
    engine: "llama.cpp",
    choice: "high",
    levels: LLAMA_LEVELS,
    want: { reasoning_effort: "high" },
  },
  {
    engine: "llama.cpp",
    choice: "max",
    levels: LLAMA_LEVELS,
    want: { reasoning_effort: "high" },
  },
  { engine: "llama.cpp", choice: "on", want: {} },
  // Strata and Basalt: as before, and Basalt's max
  {
    engine: "strata",
    choice: "off",
    levels: STRATA_LEVELS,
    want: { enable_thinking: false, reasoning_effort: "none" },
  },
  {
    engine: "strata",
    choice: "low",
    levels: STRATA_LEVELS,
    want: { reasoning_effort: "low" },
  },
  {
    engine: "strata",
    choice: "max",
    levels: STRATA_LEVELS,
    want: { reasoning_effort: "high" },
  },
  {
    engine: "basalt",
    choice: "off",
    levels: BASALT_LEVELS,
    want: { enable_thinking: false, reasoning_effort: "none" },
  },
  {
    engine: "basalt",
    choice: "max",
    levels: BASALT_LEVELS,
    want: { reasoning_effort: "max" },
  },
  // vLLM, SGLang, TabbyAPI: the kwarg for off, an explicit enable for on
  { engine: "vllm", choice: "off", want: { enable_thinking: false } },
  { engine: "vllm", choice: "on", want: { enable_thinking: true } },
  {
    engine: "vllm",
    choice: "medium",
    want: { enable_thinking: true, reasoning_effort: "medium" },
  },
  {
    engine: "vllm",
    choice: "max",
    want: { enable_thinking: true, reasoning_effort: "high" },
  },
  {
    engine: "vllm",
    choice: "off",
    model: "openai/gpt-oss-120b",
    want: { enable_thinking: false },
  },
  { engine: "sglang", choice: "off", want: { enable_thinking: false } },
  {
    engine: "sglang",
    choice: "low",
    want: { enable_thinking: true, reasoning_effort: "low" },
  },
  { engine: "tabby", choice: "off", want: { enable_thinking: false } },
  {
    engine: "tabby",
    choice: "high",
    want: { enable_thinking: true, reasoning_effort: "high" },
  },
  // LM Studio ignores chat_template_kwargs: reasoning_effort only
  { engine: "lmstudio", choice: "off", want: { reasoning_effort: "none" } },
  {
    engine: "lmstudio",
    choice: "off",
    offOk: false,
    thinks: true,
    levels: LLAMA_LEVELS,
    want: {},
  },
  {
    engine: "lmstudio",
    choice: "medium",
    want: { reasoning_effort: "medium" },
  },
  { engine: "lmstudio", choice: "max", want: { reasoning_effort: "high" } },
  { engine: "lmstudio", choice: "on", want: {} },
  {
    engine: "lmstudio",
    choice: "high",
    thinks: true,
    levels: [],
    want: {},
  },
  // Ollama's /v1 drops chat_template_kwargs; levels only for a thinking model
  { engine: "ollama", choice: "off", want: { reasoning_effort: "none" } },
  {
    engine: "ollama",
    choice: "off",
    thinks: true,
    offOk: false,
    levels: LLAMA_LEVELS,
    want: {},
  },
  { engine: "ollama", choice: "high", want: {} },
  { engine: "ollama", choice: "high", thinks: false, want: {} },
  {
    engine: "ollama",
    choice: "high",
    thinks: true,
    levels: LLAMA_LEVELS,
    want: { reasoning_effort: "high" },
  },
  {
    engine: "ollama",
    choice: "on",
    thinks: true,
    want: { reasoning_effort: "medium" },
  },
  // A local server not identified: what was sent before
  { engine: undefined, choice: "off", want: { enable_thinking: false } },
  {
    engine: undefined,
    choice: "medium",
    levels: STRATA_LEVELS,
    want: { reasoning_effort: "medium" },
  },
  { engine: undefined, choice: "medium", want: {} },
];

describe("thinkingFieldsFor: one mapping per engine", () => {
  for (const row of ROWS) {
    const label = `${row.engine ?? "unknown"} ${row.choice}${
      row.levels ? ` [${row.levels.join(",")}]` : ""
    }${row.model ? ` ${row.model}` : ""}${
      row.thinks !== undefined ? ` thinks=${row.thinks}` : ""
    }${row.offOk !== undefined ? ` offOk=${row.offOk}` : ""}`;
    it(label, () => {
      expect(
        thinkingFieldsFor(row.choice, {
          engine: row.engine,
          levels: row.levels,
          model: row.model,
          thinks: row.thinks,
          offOk: row.offOk,
        }),
      ).toEqual(row.want);
    });
  }

  it("never sends `none` to gpt-oss on vLLM or SGLang, whatever the levels", () => {
    for (const engine of ["vllm", "sglang"] as const) {
      for (const choice of [
        "off",
        "on",
        "low",
        "medium",
        "high",
        "max",
      ] as const) {
        const fields = thinkingFieldsFor(choice, {
          engine,
          model: "gpt-oss-20b",
          levels: ["none", "low", "medium", "high"],
        });
        expect(fields.reasoning_effort).not.toBe("none");
      }
    }
  });

  it("never sends `off` or `max` to LM Studio", () => {
    for (const choice of ["off", "on", "low", "high", "max"] as const) {
      const effort = thinkingFieldsFor(choice, {
        engine: "lmstudio",
        levels: ["off", "on", "low", "high", "max"],
      }).reasoning_effort;
      expect(effort === "off" || effort === "max").toBe(false);
    }
  });
});

describe("thinkingChoiceFromOptions", () => {
  it("is undefined when the request says nothing", () => {
    expect(thinkingChoiceFromOptions({})).toBeUndefined();
  });
  it("reads off, on and the budget's level", () => {
    expect(thinkingChoiceFromOptions({ reasoning: false })).toBe("off");
    expect(thinkingChoiceFromOptions({ reasoning: true })).toBe("on");
    expect(
      thinkingChoiceFromOptions({
        reasoning: true,
        reasoningBudgetTokens: 1024,
      }),
    ).toBe("low");
    expect(
      thinkingChoiceFromOptions({
        reasoning: true,
        reasoningBudgetTokens: 2048,
      }),
    ).toBe("medium");
    expect(
      thinkingChoiceFromOptions({
        reasoning: true,
        reasoningBudgetTokens: 16384,
      }),
    ).toBe("high");
    expect(
      thinkingChoiceFromOptions({
        reasoning: true,
        reasoningBudgetTokens: 32768,
      }),
    ).toBe("max");
  });
});

describe("withThinkingFields", () => {
  it("keeps the kwargs a body already has, and its own reasoning_effort", () => {
    const body = {
      model: "m",
      messages: [],
      reasoning_effort: "low",
      chat_template_kwargs: { foo: 1 },
    };
    expect(
      withThinkingFields(body, {
        enable_thinking: false,
        reasoning_effort: "none",
      }),
    ).toEqual({
      model: "m",
      messages: [],
      reasoning_effort: "low",
      chat_template_kwargs: { enable_thinking: false, foo: 1 },
    });
  });

  it("leaves reasoning_effort to the config's extra body fields", () => {
    const out = withThinkingFields(
      { model: "m", messages: [] },
      { reasoning_effort: "high" },
      { reasoning_effort: "low" },
    );
    expect(out).toEqual({ model: "m", messages: [] });
  });
});

describe("what a server says about a model's thinking", () => {
  it("Ollama /api/show: gpt-oss names its levels and cannot turn off", () => {
    expect(
      thinkingFromOllamaShow(fixture("ollama", "show-gpt-oss.json")),
    ).toEqual({
      thinks: true,
      levels: ["low", "medium", "high"],
      default: "medium",
      offOk: false,
    });
  });
  it("Ollama /api/show: Qwen 3 is on or off, on by default", () => {
    expect(
      thinkingFromOllamaShow(fixture("ollama", "show-qwen3.json")),
    ).toEqual({
      thinks: true,
      levels: [],
      default: "on",
      offOk: true,
    });
  });
  it("Ollama /api/show: an older server lists the capability alone", () => {
    expect(
      thinkingFromOllamaShow(fixture("ollama", "show-thinking-legacy.json")),
    ).toEqual({ thinks: true, default: "on" });
  });
  it("Ollama /api/show: no thinking capability", () => {
    expect(
      thinkingFromOllamaShow(fixture("ollama", "show-llama3.json")),
    ).toEqual({
      thinks: false,
    });
  });
  it("Ollama /api/show: no answer says nothing", () => {
    expect(thinkingFromOllamaShow(undefined)).toBeUndefined();
  });

  const lms = fixture("lmstudio", "api-v1-models.json");
  it("LM Studio /api/v1/models: Gemma 4 is off or on, on by default", () => {
    expect(thinkingFromLmStudio(lms, "google/gemma-4-26b-a4b")).toEqual({
      thinks: true,
      levels: [],
      default: "on",
      offOk: true,
    });
  });
  it("LM Studio /api/v1/models: gpt-oss takes levels and no off", () => {
    expect(thinkingFromLmStudio(lms, "openai/gpt-oss-20b")).toEqual({
      thinks: true,
      levels: ["low", "medium", "high"],
      default: "medium",
      offOk: false,
    });
  });
  it("LM Studio /api/v1/models: no reasoning block says nothing", () => {
    expect(thinkingFromLmStudio(lms, "meta/llama-3.1-8b")).toBeUndefined();
    expect(thinkingFromLmStudio(lms, "not-listed")).toBeUndefined();
  });

  it("/props: Basalt's flag with no list", () => {
    expect(
      thinkingFromProps(fixture("basalt", "props-2026-12-10.json")),
    ).toEqual({ thinks: true, levels: BASALT_LEVELS });
  });
  it("/props: no reasoning effort says nothing", () => {
    expect(
      thinkingFromProps({ chat_template_caps: { supports_tools: true } }),
    ).toBeUndefined();
  });
});

describe("engineOfAnswers", () => {
  const models = (owned_by: string, extra: object = {}) => ({
    data: [{ id: "m", owned_by, ...extra }],
  });
  it("names each server from its own answers", () => {
    expect(
      engineOfAnswers({ props: fixture("basalt", "props-2026-12-10.json") }),
    ).toBe("basalt");
    expect(engineOfAnswers({ status: { service: "strata" } })).toBe("strata");
    expect(engineOfAnswers({ models: models("vllm") })).toBe("vllm");
    expect(
      engineOfAnswers({ models: models("sglang", { max_model_len: 8192 }) }),
    ).toBe("sglang");
    expect(
      engineOfAnswers({ models: models("tabbyAPI", { max_model_len: 8192 }) }),
    ).toBe("tabby");
    expect(
      engineOfAnswers({ props: { default_generation_settings: { n_ctx: 1 } } }),
    ).toBe("llama.cpp");
    expect(engineOfAnswers({ lmStudioModels: { models: [] } })).toBe(
      "lmstudio",
    );
    expect(engineOfAnswers({ ollamaVersion: { version: "0.12.0" } })).toBe(
      "ollama",
    );
    expect(engineOfAnswers({ models: models("organization_owner") })).toBe(
      undefined,
    );
  });
});

describe("withLocalThinking", () => {
  beforeEach(() => {
    resetPromptProgressSupport();
    resetStrataServers();
  });

  const none = async () => ({ ok: false, status: 404 }) as Response;

  it("leaves a hosted address as it was", async () => {
    const body = { model: "m", messages: [] };
    const out = await withLocalThinking(
      body,
      { reasoning: false },
      { apiBase: "https://api.example.com/v1/", fetchFn: none },
    );
    expect(out).toBe(body);
  });

  it("says nothing when the request says nothing", async () => {
    const body = { model: "m", messages: [] };
    const out = await withLocalThinking(
      body,
      {},
      { apiBase: "http://127.0.0.1:8000/v1/", fetchFn: none },
    );
    expect(out).toBe(body);
  });

  it("uses the stored facts' engine: vLLM gets an explicit enable", async () => {
    const out = await withLocalThinking(
      { model: "Qwen/Qwen3-8B", messages: [] },
      { reasoning: true, reasoningBudgetTokens: 2048 },
      {
        apiBase: "http://127.0.0.1:8000/v1/",
        fetchFn: none,
        thinking: { engine: "vllm" },
      },
    );
    expect(out).toEqual({
      model: "Qwen/Qwen3-8B",
      messages: [],
      reasoning_effort: "medium",
      chat_template_kwargs: { enable_thinking: true },
    });
  });

  it("takes the provider as the engine when nothing was stored", async () => {
    const out = await withLocalThinking(
      { model: "qwen3", messages: [] },
      { reasoning: false },
      {
        apiBase: "http://127.0.0.1:1234/v1/",
        providerName: "lmstudio",
        fetchFn: none,
      },
    );
    expect(out).toEqual({
      model: "qwen3",
      messages: [],
      reasoning_effort: "none",
    });
  });

  it("asks /props and /v1/status when nothing else says: Strata", async () => {
    const fetchFn = (async (url: URL) => {
      const p = new URL(String(url)).pathname;
      if (p === "/v1/status") {
        return {
          ok: true,
          status: 200,
          json: async () => ({ service: "strata" }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    }) as unknown as typeof fetch;
    const out = await withLocalThinking(
      { model: "q", messages: [] },
      { reasoning: false },
      { apiBase: "http://127.0.0.1:8080/v1/", fetchFn },
    );
    expect(out).toEqual({
      model: "q",
      messages: [],
      reasoning_effort: "none",
      chat_template_kwargs: { enable_thinking: false },
    });
  });
});
