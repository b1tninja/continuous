import { findLlmInfo } from "@continuedev/llm-info";
import { afterEach, describe, expect, it } from "vitest";

import props from "./__fixtures__/basalt/props-2026-12-10.json";
import OpenAI from "./llms/OpenAI";
import { refreshServerFacts, resetServerFacts } from "./serverFactsStore";

// Addresses of this file's own: the fact store is shared by the test run
const BASALT = "http://127.0.0.1:18090/v1";
const GATEWAY = "http://10.0.0.5:18091/v1";
const UNASKED = "http://127.0.0.1:18092/v1";

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200 });

/** An inference server: its /props says so. */
const inferenceServer = (async (input: string | URL) =>
  new URL(String(input)).pathname === "/props"
    ? json(props)
    : json({ data: [] })) as typeof fetch;

/** A gateway (LiteLLM, Portkey): a bare model list, nothing else. */
const gateway = (async (input: string | URL) =>
  new URL(String(input)).pathname === "/v1/models"
    ? json({ data: [{ id: "gpt-4o", object: "model" }] })
    : new Response("", { status: 404 })) as typeof fetch;

afterEach(() => resetServerFacts());

describe("a model on a local OpenAI-compatible address", () => {
  it("on a server that says it is an inference server: no window or limit from the name", async () => {
    for (const model of ["glm-5-next", "gpt-4o"]) {
      await refreshServerFacts(
        { apiBase: BASALT, model },
        { fetchFn: inferenceServer },
      );
      const llm = new OpenAI({ model, apiBase: BASALT });
      // The server's window, never the hosted model's
      expect(llm.contextLength).toBe(1_048_576);
      expect(llm.maxTokensSource).toBe("none");
      expect(llm.completionOptions.maxTokens).toBeUndefined();
    }
  });

  it("on a gateway serving hosted models: the hosted model's figures stay", async () => {
    await refreshServerFacts(
      { apiBase: GATEWAY, model: "gpt-4" },
      { fetchFn: gateway },
    );
    const llm = new OpenAI({ model: "gpt-4", apiBase: GATEWAY });
    expect(llm.contextLengthSource).toBe("published");
    expect(llm.maxTokensSource).toBe("published");
  });

  it("before the server was ever asked: the name's figures stay until it answers", () => {
    const llm = new OpenAI({ model: "gpt-4o", apiBase: UNASKED });
    expect(llm.contextLengthSource).toBe("published");
  });

  it("keeps the published window on the hosted API", () => {
    const hosted = new OpenAI({ model: "gpt-4o", apiKey: "k" });
    expect(hosted.contextLengthSource).toBe("published");
  });

  it("keeps a configured 4,096 as configured", () => {
    const llm = new OpenAI({
      model: "qwen4-35b-a3b",
      apiBase: UNASKED,
      completionOptions: { model: "qwen4-35b-a3b", maxTokens: 4096 },
    });
    expect(llm.maxTokensSource).toBe("config");
    expect(llm.completionOptions.maxTokens).toBe(4096);
  });
});

describe("the GLM-5 pattern", () => {
  it("matches GLM-5 and its variants, not names that only contain it", () => {
    expect(findLlmInfo("glm-5")?.model).toBe("glm-5");
    expect(findLlmInfo("z-ai/glm-5")?.model).toBe("glm-5");
    expect(findLlmInfo("glm-5.3")?.model).not.toBe("glm-5");
    expect(findLlmInfo("my-glm-5-finetune")?.model).not.toBe("glm-5");
    expect(findLlmInfo("glm-50")?.model).not.toBe("glm-5");
  });
});
