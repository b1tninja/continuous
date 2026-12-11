import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  refreshServerFacts,
  resetServerFacts,
} from "core/llm/serverFactsStore.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { refreshModelServerFacts } from "../util/serverFactsChecks.js";
import { getModelContextLimit } from "../util/tokenizer.js";

import { factsCommand } from "./facts.js";

/** Basalt's answers of 2026-12-10, trimmed to what is read. */
const PROPS = {
  default_generation_settings: {
    n_ctx: 1048576,
    params: { temperature: 1.0, top_p: 0.95, top_k: 20, n_predict: -1 },
  },
  total_slots: 64,
  modalities: { vision: false },
  chat_template_caps: {
    supports_tool_calls: true,
    supports_reasoning_effort: true,
  },
  build_info: "basalt 0.6.2",
};
const STATUS = { service: "basalt", concurrency: { serving: 64 } };

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200 });
const basalt = (async (input: string | URL) => {
  const path = new URL(String(input)).pathname;
  if (path === "/props") return json(PROPS);
  if (path === "/v1/status") return json(STATUS);
  return json({ data: [] });
}) as typeof fetch;

let dir: string;
let file: string;
beforeEach(() => {
  resetServerFacts();
  dir = mkdtempSync(join(tmpdir(), "cn-server-facts-"));
  file = join(dir, "server-facts.json");
});
afterEach(() => {
  resetServerFacts();
  rmSync(dir, { recursive: true, force: true });
});

describe("continuous facts with a local server's facts", () => {
  it("prints each value with its source, and the settings that disagree", async () => {
    const apiBase = "http://127.0.0.1:8088/v1/";
    // Seen now, on a fixed day for the line that names it
    const seen = new Date();
    await refreshServerFacts(
      { apiBase, model: "qwen4-35b-a3b" },
      { fetchFn: basalt, file, now: () => seen },
    );
    const day = seen.toISOString().slice(0, 10);
    const lines: string[] = [];
    const code = await factsCommand({
      config: {
        models: [
          {
            name: "Basalt",
            provider: "openai",
            model: "qwen4-35b-a3b",
            apiBase,
            contextLength: 2000000,
            defaultCompletionOptions: { maxTokens: 4096 },
          },
        ],
      },
      serverFactsFile: file,
      measuredFile: join(dir, "m.json"),
      now: "2026-12-10",
      out: (l) => lines.push(l),
    });
    expect(code).toBe(0);
    const text = lines.join("\n");
    expect(text).toContain(`Server 127.0.0.1:8088, basalt, seen ${day}:`);
    expect(text).toContain("Context window: 1,048,576 (/props n_ctx)");
    expect(text).toContain(
      "error: contextLength is 2,000,000 but the server at 127.0.0.1:8088 runs qwen4-35b-a3b with 1,048,576",
    );
    expect(text).toContain("info: maxTokens 4,096 is sent to a server");
  });
});

describe("cn's background refresh at start", () => {
  it("asks a local model's server with its key, so its facts stay fresh", async () => {
    const seen: string[] = [];
    const fetchFn = (async (input: string | URL, init?: RequestInit) => {
      seen.push(
        `${new URL(String(input)).pathname} ${(init?.headers as Record<string, string>)?.Authorization ?? ""}`,
      );
      return basalt(input);
    }) as typeof fetch;
    const entry = await refreshModelServerFacts(
      {
        provider: "openai",
        model: "qwen4-35b-a3b",
        apiBase: "http://127.0.0.1:8088/v1/",
        apiKey: "test-key",
      } as any,
      { fetchFn, file },
    );
    expect(entry?.facts.contextLength?.value).toBe(1_048_576);
    expect(seen.sort()).toEqual([
      "/props Bearer test-key",
      "/v1/models Bearer test-key",
      "/v1/status Bearer test-key",
    ]);
  });

  it("asks nothing for a hosted model", async () => {
    const seen: string[] = [];
    const fetchFn = (async (input: string | URL) => {
      seen.push(String(input));
      return basalt(input);
    }) as typeof fetch;
    await refreshModelServerFacts(
      { provider: "openai", model: "gpt-4o", apiKey: "k" } as any,
      { fetchFn, file },
    );
    await refreshModelServerFacts(
      {
        provider: "anthropic",
        model: "claude",
        apiBase: "http://127.0.0.1:9/v1",
      } as any,
      { fetchFn, file },
    );
    expect(seen).toEqual([]);
  });
});

describe("cn's window for a local model", () => {
  it("is the server's when the config sets none, and never above it", async () => {
    // The run's own global store: its own address, so no other test sees it
    const apiBase = "http://127.0.0.1:18089/v1/";
    await refreshServerFacts(
      { apiBase, model: "cn-window-test" },
      { fetchFn: basalt },
    );
    const model = {
      name: "m",
      provider: "openai",
      model: "cn-window-test",
      apiBase,
    };
    expect(getModelContextLimit(model as any)).toBe(1_048_576);
    expect(
      getModelContextLimit({ ...model, contextLength: 2_000_000 } as any),
    ).toBe(1_048_576);
    expect(
      getModelContextLimit({ ...model, contextLength: 32_768 } as any),
    ).toBe(32_768);
  });
});
