import { beforeEach, describe, expect, it } from "vitest";

import basaltProps from "./__fixtures__/basalt/props-2026-12-10.json";
import lmStudioModels from "./__fixtures__/lmstudio/api-v1-models.json";
import showGptOss from "./__fixtures__/ollama/show-gpt-oss.json";
import showLlama3 from "./__fixtures__/ollama/show-llama3.json";
import {
  capsFromProps,
  isStrataServer,
  listOpenAICompatibleModels,
  resetStrataServers,
} from "./localServers";

const json = (body: unknown, code = 200) =>
  new Response(JSON.stringify(body), { status: code });

beforeEach(() => resetStrataServers());

describe("what Detect reads about a model's thinking", () => {
  it("reads /props supports_reasoning_effort (Basalt)", () => {
    const caps = capsFromProps(basaltProps);
    expect(caps.thinking).toBe(true);
    expect(caps.thinkingLevels).toContain("max");
  });

  it("reads Ollama's /api/show for each model", async () => {
    const fetchFn = (async (input: string | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.pathname === "/v1/models") {
        return json({ data: [{ id: "gpt-oss:20b" }, { id: "llama3:8b" }] });
      }
      if (url.pathname === "/api/ps") return json({ models: [] });
      if (url.pathname === "/api/show") {
        const { model } = JSON.parse(String(init?.body));
        return json(model === "gpt-oss:20b" ? showGptOss : showLlama3);
      }
      return json({}, 404);
    }) as typeof fetch;
    const models = await listOpenAICompatibleModels(
      "http://127.0.0.1:11434/v1/",
      undefined,
      fetchFn,
    );
    const gptOss = models.find((m) => m.name === "gpt-oss:20b");
    expect(gptOss).toMatchObject({
      thinking: true,
      thinkingLevels: ["low", "medium", "high"],
      thinkingDefault: "medium",
    });
    expect(models.find((m) => m.name === "llama3:8b")?.thinking).toBe(false);
  });

  it("reads LM Studio's /api/v1/models once for all models", async () => {
    const asked: string[] = [];
    const fetchFn = (async (input: string | URL) => {
      const url = new URL(String(input));
      asked.push(url.pathname);
      if (url.pathname === "/v1/models") {
        return json({
          data: [{ id: "openai/gpt-oss-20b" }, { id: "meta/llama-3.1-8b" }],
        });
      }
      if (url.pathname === "/api/v0/models") {
        return json({
          data: [
            { id: "openai/gpt-oss-20b", type: "llm" },
            { id: "meta/llama-3.1-8b", type: "llm" },
          ],
        });
      }
      if (url.pathname === "/api/v1/models") return json(lmStudioModels);
      return json({}, 404);
    }) as typeof fetch;
    const models = await listOpenAICompatibleModels(
      "http://127.0.0.1:1234/v1/",
      undefined,
      fetchFn,
    );
    expect(models.find((m) => m.name === "openai/gpt-oss-20b")).toMatchObject({
      thinking: true,
      thinkingLevels: ["low", "medium", "high"],
      thinkingDefault: "medium",
    });
    // No reasoning block: nothing said
    expect(
      models.find((m) => m.name === "meta/llama-3.1-8b")?.thinking,
    ).toBeUndefined();
    expect(asked.filter((p) => p === "/api/v1/models")).toHaveLength(1);
  });
});

describe("isStrataServer", () => {
  it("asks again after no answer, and remembers an answer", async () => {
    let up = false;
    let calls = 0;
    const fetchFn = (async () => {
      calls++;
      if (!up) throw new Error("ECONNREFUSED");
      return json({ service: "strata" });
    }) as typeof fetch;
    const base = "http://127.0.0.1:9411/v1/";
    expect(await isStrataServer(base, fetchFn)).toBe(false);
    up = true;
    expect(await isStrataServer(base, fetchFn)).toBe(true);
    expect(await isStrataServer(base, fetchFn)).toBe(true);
    expect(calls).toBe(2);
  });

  it("remembers a server that answered as something else", async () => {
    let calls = 0;
    const fetchFn = (async () => {
      calls++;
      return json({}, 404);
    }) as typeof fetch;
    const base = "http://127.0.0.1:9412/v1/";
    expect(await isStrataServer(base, fetchFn)).toBe(false);
    expect(await isStrataServer(base, fetchFn)).toBe(false);
    expect(calls).toBe(1);
  });
});
