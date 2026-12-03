import { afterEach, describe, expect, it, vi } from "vitest";

import { testConnectionCommand } from "./testConnection.js";
import { findConfiguredConnection } from "./testConnectionConfig.js";

const config = {
  models: [
    {
      name: "Local Qwen",
      provider: "lmstudio",
      model: "qwen3-coder",
      apiBase: "http://localhost:1234/v1",
    },
    {
      name: "Work",
      provider: "openai",
      model: "gpt-x",
      apiKey: "${{ secrets.WORK_KEY }}",
    },
    {
      name: "Literal",
      provider: "openai",
      model: "gpt-y",
      apiKey: "sk-in-file",
    },
    { name: "No provider", model: "orphan" },
  ],
};

afterEach(() => vi.restoreAllMocks());

describe("findConfiguredConnection", () => {
  it("matches by name, then by model id", () => {
    expect(findConfiguredConnection(config, "Local Qwen")).toMatchObject({
      provider: "lmstudio",
      model: "qwen3-coder",
      apiBase: "http://localhost:1234/v1",
    });
    expect(findConfiguredConnection(config, "gpt-x")?.provider).toBe("openai");
  });

  it("turns a secret reference into the variable name and keeps a literal key", () => {
    expect(findConfiguredConnection(config, "Work")?.apiKeyEnv).toBe(
      "WORK_KEY",
    );
    expect(findConfiguredConnection(config, "Literal")?.apiKey).toBe(
      "sk-in-file",
    );
  });

  it("returns undefined for an unknown model, an entry without a provider, or no config", () => {
    expect(findConfiguredConnection(config, "nope")).toBeUndefined();
    expect(findConfiguredConnection(config, "No provider")).toBeUndefined();
    expect(findConfiguredConnection(undefined, "x")).toBeUndefined();
  });
});

describe("testConnectionCommand with a model from config.yaml", () => {
  function capture() {
    const out: string[] = [];
    vi.spyOn(process.stdout, "write").mockImplementation((s) => {
      out.push(String(s));
      return true;
    });
    vi.spyOn(process.stderr, "write").mockImplementation((s) => {
      out.push(String(s));
      return true;
    });
    return out;
  }

  it("reads provider, base and key variable from the config", async () => {
    capture();
    const urls: string[] = [];
    const heads: unknown[] = [];
    const fetchFn = (async (url: string, init?: { headers?: unknown }) => {
      urls.push(url);
      heads.push(init?.headers);
      return {
        ok: true,
        status: 200,
        json: async () => ({ data: [{ id: "m" }] }),
        text: async () => "",
      };
    }) as never;
    const code = await testConnectionCommand({
      model: "Work",
      config,
      env: { WORK_KEY: "k-123" },
      fetchFn,
      record: false,
    });
    expect(code).toBe(0);
    expect(JSON.stringify(heads)).toContain("k-123");
  });

  it("names the config when the model is not in it", async () => {
    const out = capture();
    expect(await testConnectionCommand({ model: "nope", config })).toBe(2);
    expect(out.join("")).toContain("No model named nope in config.yaml");
  });

  it("still needs a provider or a model", async () => {
    const out = capture();
    expect(await testConnectionCommand({})).toBe(2);
    expect(out.join("")).toContain("--provider");
  });
});
