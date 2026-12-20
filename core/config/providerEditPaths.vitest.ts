import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { annotateKeyStorage, storeSecret } from "./secretStorage";

/**
 * The ways back into a provider's settings after the first setup: what the
 * Connections card is told about a config it cannot fully describe, and
 * where a replacement key ends up. Every key below is an obvious fake.
 */

function memoryIde(initial: Record<string, string> = {}) {
  const store: Record<string, string> = { ...initial };
  return {
    store,
    ide: {
      writeSecrets: vi.fn(async (s: Record<string, string>) => {
        Object.assign(store, s);
      }),
      readSecrets: vi.fn(async (keys: string[]) =>
        Object.fromEntries(
          keys.filter((k) => k in store).map((k) => [k, store[k]]),
        ),
      ),
    },
  };
}

describe("readProviderConnections", () => {
  let dir: string;
  let mod: typeof import("./providerSetup");
  const write = (text: string) =>
    fs.writeFileSync(path.join(dir, "config.yaml"), text);

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "provider-edit-paths-"));
    process.env.CONTINUE_GLOBAL_DIR = dir;
    vi.resetModules();
    mod = await import("./providerSetup");
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    delete process.env.CONTINUE_GLOBAL_DIR;
  });

  it("says which file is broken and where, instead of calling it not a local YAML config", () => {
    write(
      [
        "name: c",
        "version: 1",
        "models:",
        "  - name: Sonnet",
        "    provider: bedrock",
        "     model: oops", // bad indentation
        "",
      ].join("\n"),
    );
    const read = mod.readProviderConnections();
    expect(read.editable).toBe(true);
    expect(read.problem).toMatch(/config\.yaml/);
    expect(read.problem).toMatch(/line \d+/);
    expect(read.problemLine).toBeGreaterThan(0);
    expect(read.configUri).toMatch(/^file:\/\/.*config\.yaml$/);
  });

  it("lists entries it cannot describe, with the line each is on", () => {
    write(
      [
        "name: c",
        "version: 1",
        "models:",
        "  - name: Sonnet",
        "    provider: bedrock",
        "    model: anthropic.claude-sonnet",
        "  - uses: someone/some-model-block",
        "  - name: Catalog one",
        "    from: missing-catalog-model",
        "  - name: Via account",
        "    connection: no-such-account",
        "    model: m",
        "",
      ].join("\n"),
    );
    const read = mod.readProviderConnections({
      providers: path.join(dir, "providers.yaml"),
      models: path.join(dir, "models.yaml"),
    });
    expect(read.connections).toHaveLength(1);
    expect(read.connections[0].line).toBe(4);
    expect(read.unlisted).toEqual([
      expect.objectContaining({
        name: "someone/some-model-block",
        line: 7,
        reason: expect.stringMatching(/block someone\/some-model-block/),
      }),
      expect.objectContaining({
        name: "Catalog one",
        line: 8,
        reason: expect.stringMatching(/missing-catalog-model/),
      }),
      expect.objectContaining({
        name: "Via account",
        line: 10,
        reason: expect.stringMatching(/no-such-account/),
      }),
    ]);
  });

  it("a save to a broken file fails with the file's error, not 'not a local YAML file'", () => {
    write("models:\n  - name: A\n    provider: openai\n     model: x\n");
    expect(() =>
      mod.saveProviderModels({
        provider: "openai",
        add: [{ title: "B", provider: "openai", model: "b" } as any],
      }),
    ).toThrowError(mod.ProviderSetupError);
    try {
      mod.saveProviderModels({
        provider: "openai",
        add: [{ title: "B", provider: "openai", model: "b" } as any],
      });
    } catch (e) {
      expect((e as Error).message).toMatch(/config\.yaml/);
    }
  });
});

describe("replacing a key", () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "replace-key-"));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("refuses to write ~/.continuous/.env when secure storage holds the same name, which would win", async () => {
    const { ide } = memoryIde({ CONTINUOUS_BEDROCK_API_KEY: "old-fake" });
    const result = await storeSecret({
      ide,
      name: "CONTINUOUS_BEDROCK_API_KEY",
      value: "new-fake",
      storage: "env",
      continueDir: dir,
    });
    expect(result.stored).toBe(false);
    expect(result.error).toMatch(/secure storage/);
    expect(result.error).not.toMatch(/fake/);
    expect(fs.existsSync(path.join(dir, ".env"))).toBe(false);
  });
});

describe("annotateKeyStorage: keys from the environment", () => {
  const saved = { ...process.env };
  afterEach(() => {
    for (const k of ["AWS_BEARER_TOKEN_BEDROCK", "TEST_ONLY_FAKE_KEY_NAME"]) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  it("names the environment variable a Bedrock connection without a key falls back to", async () => {
    process.env.AWS_BEARER_TOKEN_BEDROCK = "fake-token-for-test";
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "annotate-env-"));
    try {
      const out = await annotateKeyStorage(
        [
          {
            provider: "bedrock",
            connection: { region: "us-east-1" },
            models: [],
            key: { state: "none" },
          },
          {
            provider: "bedrock",
            connection: { region: "us-east-1", profile: "work" },
            models: [],
            key: { state: "none" },
          },
          {
            provider: "anthropic",
            connection: {},
            models: [],
            key: { state: "none" },
          },
        ],
        {
          ide: memoryIde().ide,
          continueDir: dir,
          secureStorageAvailable: true,
        },
      );
      expect(out[0].key.envVar).toBe("AWS_BEARER_TOKEN_BEDROCK");
      // An explicit profile turns the fallback off (Bedrock._resolveApiKey)
      expect(out[1].key.envVar).toBeUndefined();
      expect(out[2].key.envVar).toBeUndefined();
      expect(JSON.stringify(out)).not.toMatch(/fake-token/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("says when a referenced secret is only in the process environment", async () => {
    process.env.TEST_ONLY_FAKE_KEY_NAME = "fake";
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "annotate-env-"));
    try {
      const out = await annotateKeyStorage(
        [
          {
            provider: "openai",
            connection: {},
            models: [],
            key: { state: "secret", secretName: "TEST_ONLY_FAKE_KEY_NAME" },
          },
        ],
        {
          ide: memoryIde().ide,
          continueDir: dir,
          secureStorageAvailable: true,
        },
      );
      expect(out[0].key.storedIn).toEqual({
        secure: false,
        env: false,
        process: true,
      });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("the model settings' API key line when no key is set", () => {
  it("names Bedrock's environment variable instead of saying no key is sent", async () => {
    const { fieldFor, notSetSentence } =
      await import("./modelEdit/modelEditFields");
    const apiKey = fieldFor(["apiKey"])!;
    for (const provider of ["bedrock", "bedrock-mantle"]) {
      const text = notSetSentence(apiKey, { provider, model: "m" });
      expect(text).toMatch(/AWS_BEARER_TOKEN_BEDROCK/);
      expect(text).not.toMatch(/no key is sent/);
    }
    expect(notSetSentence(apiKey, { provider: "anthropic", model: "m" })).toBe(
      "Not set: no key is sent",
    );
  });
});
