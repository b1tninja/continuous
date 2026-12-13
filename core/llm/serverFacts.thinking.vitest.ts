import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import lmStudioModels from "./__fixtures__/lmstudio/api-v1-models.json";
import showGptOss from "./__fixtures__/ollama/show-gpt-oss.json";
import showLlama3 from "./__fixtures__/ollama/show-llama3.json";
import basaltProps from "./__fixtures__/basalt/props-2026-12-10.json";
import {
  describeServerFacts,
  parseServerFacts,
  thinkingOfFacts,
} from "./serverFacts";
import { refreshServerFacts, resetServerFacts } from "./serverFactsStore";

const json = (body: unknown, code = 200) =>
  new Response(JSON.stringify(body), { status: code });

let dir: string;
let file: string;
beforeEach(() => {
  resetServerFacts();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "server-facts-thinking-"));
  file = path.join(dir, "server-facts.json");
});
afterEach(() => {
  resetServerFacts();
  fs.rmSync(dir, { recursive: true, force: true });
});

/** A server answering `routes` by path; `seen` collects method and path. */
function server(
  routes: Record<string, unknown>,
  seen: string[] = [],
): typeof fetch {
  return (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    seen.push(`${init?.method ?? "GET"} ${url.pathname}`);
    const body = routes[url.pathname];
    return body === undefined ? json({ error: "not found" }, 404) : json(body);
  }) as typeof fetch;
}

describe("server facts about thinking", () => {
  it("asks Ollama's native API, and only Ollama's /api/show", async () => {
    const seen: string[] = [];
    const entry = await refreshServerFacts(
      { apiBase: "http://127.0.0.1:11434/", model: "gpt-oss:20b" },
      {
        fetchFn: server(
          {
            "/api/version": { version: "0.13.0" },
            "/api/show": showGptOss,
          },
          seen,
        ),
        file,
      },
    );
    expect(seen.sort()).toEqual([
      "GET /api/v1/models",
      "GET /api/version",
      "GET /models",
      "GET /props",
      "GET /status",
      "POST /api/show",
    ]);
    expect(thinkingOfFacts(entry)).toEqual({
      engine: "ollama",
      thinks: true,
      levels: ["low", "medium", "high"],
      default: "medium",
      offOk: false,
    });
    // Not an inference server that owns the window: nothing else changes
    expect(entry?.facts.inferenceServer).toBeUndefined();
    expect(entry?.facts.server).toBeUndefined();
  });

  it("reads an Ollama model without the thinking capability", () => {
    const facts = parseServerFacts(
      { ollamaVersion: { version: "0.13.0" }, ollamaShow: showLlama3 },
      "llama3:8b",
    );
    expect(facts.thinking).toEqual({
      engine: "ollama",
      thinks: false,
      from: "/api/show capabilities",
    });
  });

  it("asks LM Studio once for every model's reasoning", async () => {
    const seen: string[] = [];
    const entry = await refreshServerFacts(
      { apiBase: "http://127.0.0.1:1234/v1/", model: "google/gemma-4-26b-a4b" },
      {
        fetchFn: server(
          {
            "/v1/models": {
              data: [
                {
                  id: "google/gemma-4-26b-a4b",
                  owned_by: "organization_owner",
                },
              ],
            },
            "/api/v1/models": lmStudioModels,
          },
          seen,
        ),
        file,
      },
    );
    expect(seen).not.toContain("POST /api/show");
    expect(thinkingOfFacts(entry)).toEqual({
      engine: "lmstudio",
      thinks: true,
      levels: [],
      default: "on",
      offOk: true,
    });
    expect(describeServerFacts(entry!.facts)).toContain(
      "Thinking: yes, default on (/api/v1/models capabilities.reasoning)",
    );
  });

  it("does not ask the native APIs of a server that named itself", async () => {
    const seen: string[] = [];
    await refreshServerFacts(
      { apiBase: "http://127.0.0.1:8000/v1/", model: "Qwen/Qwen3-8B" },
      {
        fetchFn: server(
          {
            "/v1/models": {
              data: [
                { id: "Qwen/Qwen3-8B", owned_by: "vllm", max_model_len: 32768 },
              ],
            },
          },
          seen,
        ),
        file,
      },
    );
    expect(seen.sort()).toEqual([
      "GET /props",
      "GET /v1/models",
      "GET /v1/status",
    ]);
  });

  it("names SGLang and TabbyAPI, which list vLLM's max_model_len too", () => {
    const facts = (owned_by: string) =>
      parseServerFacts(
        { models: { data: [{ id: "m", owned_by, max_model_len: 8192 }] } },
        "m",
      );
    expect(facts("sglang").server).toBe("sglang");
    expect(facts("sglang").thinking?.engine).toBe("sglang");
    expect(facts("tabbyAPI").server).toBe("tabby");
    expect(facts("vllm").server).toBe("vllm");
  });

  it("gives Strata its documented levels, and Basalt its /props levels with max", () => {
    expect(
      parseServerFacts({ status: { service: "strata" } }, "m").thinking,
    ).toEqual({
      engine: "strata",
      levels: ["none", "low", "medium", "high"],
      from: "Strata's documented levels",
    });
    expect(
      parseServerFacts({ props: basaltProps }, "qwen4").thinking?.levels,
    ).toContain("max");
  });
});
