import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  FACT_NAMES,
  REASONING_REPLAY_FORMS,
  REASONING_REPLAY_NEEDS,
  resolveFact,
  surfaceFactsLine,
  surfaceFamily,
  type Fact,
  type FactValues,
  type SurfaceRow,
} from "./surfaceFacts.js";

const fact = (over: Partial<Fact>): never =>
  ({
    value: { form: "items", need: "required" },
    level: "declared",
    source: "test",
    readOn: "2026-01-01",
    ...over,
  }) as never;

const row = (
  id: string,
  facts: SurfaceRow["facts"],
  modelFamily?: string,
): SurfaceRow => ({
  id,
  provider: "p",
  engine: "*",
  api: "responses",
  ...(modelFamily ? { modelFamily } : {}),
  facts,
});

describe("the reasoningReplay fact", () => {
  it("is one of the facts every surface is resolved for", () => {
    expect(FACT_NAMES).toContain("reasoningReplay");
  });

  it("names its forms and stances, weakest stance first", () => {
    expect(REASONING_REPLAY_FORMS).toEqual([
      "none",
      "content",
      "details",
      "items",
      "signed",
    ]);
    expect(REASONING_REPLAY_NEEDS).toEqual([
      "refused",
      "accepted",
      "recommended",
      "required",
    ]);
  });

  it("is unknown, not guessed, for a surface nobody has a row for", () => {
    const r = resolveFact("reasoningReplay", {
      provider: "bedrock-mantle",
      api: "responses",
      modelFamily: "gpt-5.6",
    });
    expect(r).toMatchObject({ layer: "none", value: undefined });
  });

  it("lets a model family differ from its surface", () => {
    const rows = [
      row("s", {
        reasoningReplay: fact({ value: { form: "items", need: "required" } }),
      }),
      row(
        "f",
        {
          reasoningReplay: fact({ value: { form: "none", need: "accepted" } }),
        },
        "fam",
      ),
    ];
    const q = { provider: "p", api: "responses", rows };
    expect(
      resolveFact("reasoningReplay", { ...q, modelFamily: "fam" }),
    ).toMatchObject({ layer: "family", value: { form: "none" } });
    expect(
      resolveFact("reasoningReplay", { ...q, modelFamily: "other" }),
    ).toMatchObject({ layer: "surface", value: { need: "required" } });
  });

  it("is overridden by the user, and a fresh measurement beats a declared row", () => {
    const rows = [row("s", { reasoningReplay: fact({}) })];
    const base = { provider: "p", api: "responses", rows };
    const measured = {
      reasoningReplay: fact({
        value: { form: "items", need: "refused" },
        level: "measured",
        k: 8,
        n: 8,
        runId: "r1",
      }),
    };
    const m = resolveFact("reasoningReplay", { ...base, measured });
    expect(m).toMatchObject({
      layer: "measured",
      value: { need: "refused" },
    });
    expect(m.drift).toContain("contradicts s");
    const u = resolveFact("reasoningReplay", {
      ...base,
      measured,
      userOverrides: { reasoningReplay: { form: "none", need: "accepted" } },
    });
    expect(u).toMatchObject({ layer: "user", value: { form: "none" } });
    expect(u.overrideNote).toContain("reasoningReplay");
  });
});

describe("the shipped reasoningReplay rows", () => {
  it("says OpenAI Responses wants reasoning items back, declared and dated", () => {
    const r = resolveFact("reasoningReplay", {
      provider: "openai",
      api: "responses",
    });
    expect(r).toMatchObject({
      layer: "surface",
      level: "declared",
      value: { form: "items", need: "required" },
      readOn: "2026-12-29",
    });
    expect(r.source).toContain("function-calling");
  });

  it("says Anthropic Messages wants signed blocks back, derived (second-hand) not declared", () => {
    const r = resolveFact("reasoningReplay", {
      provider: "anthropic",
      api: "messages",
    });
    expect(r).toMatchObject({
      level: "derived",
      value: { form: "signed", need: "required" },
    });
  });

  it("claims nothing for surfaces with no source: Ollama, and Mantle for other models", () => {
    for (const q of [
      { provider: "bedrock-mantle", api: "responses" },
      { provider: "bedrock-mantle", api: "responses", modelFamily: "gpt-oss" },
      {
        provider: "bedrock-mantle",
        api: "openai-chat",
        modelFamily: "daybreak-blue",
      },
      { provider: "ollama", engine: "ollama", api: "openai-chat" },
      { provider: "llamacpp", engine: "llamacpp", api: "openai-chat" },
    ]) {
      expect(resolveFact("reasoningReplay", q).layer).toBe("none");
    }
  });

  it("says OpenRouter's Chat Completions wants reasoning_details back for tool calling: recommended, declared", () => {
    const r = resolveFact("reasoningReplay", {
      provider: "openrouter",
      api: "openai-chat",
    });
    expect(r).toMatchObject({
      layer: "surface",
      level: "declared",
      value: { form: "details", need: "recommended" },
      readOn: "2026-12-30",
    });
    expect(r.source).toContain("openrouter.ai/docs");
    // A model-family row for another fact does not hide it
    expect(
      resolveFact("reasoningReplay", {
        provider: "openrouter",
        api: "openai-chat",
        modelFamily: "gpt-oss",
      }).value,
    ).toEqual({ form: "details", need: "recommended" });
    // Its Responses surface is a different surface and has no row
    expect(
      resolveFact("reasoningReplay", {
        provider: "openrouter",
        api: "responses",
      }).layer,
    ).toBe("none");
  });

  it("says Mantle takes reasoning for Daybreak Blue but does not need it: measured, 16 of 16, with a run id and an expiry", () => {
    const family = surfaceFamily(undefined, "openai.gpt-daybreak-blue-5.6-sol");
    expect(family).toBe("daybreak-blue");
    const r = resolveFact("reasoningReplay", {
      provider: "bedrock-mantle",
      api: "responses",
      modelFamily: family,
      now: "2026-12-30",
    });
    expect(r).toMatchObject({
      layer: "family",
      level: "measured",
      k: 16,
      n: 16,
      value: { form: "items", need: "accepted" },
    });
    expect(r.stale).toBeUndefined();
    expect(r.source).toBe("plans/live-reasoning-replay-findings.md");
    // The expiry is real: after it the fact is shown as stale, never acted on
    expect(
      resolveFact("reasoningReplay", {
        provider: "bedrock-mantle",
        api: "responses",
        modelFamily: family,
        now: "2027-04-01",
      }).stale,
    ).toBe(true);
  });

  it("does not let the Mantle finding speak for OpenAI's own API", () => {
    expect(
      resolveFact("reasoningReplay", {
        provider: "openai",
        api: "responses",
        modelFamily: "daybreak-blue",
      }),
    ).toMatchObject({ layer: "surface", value: { need: "required" } });
  });
});

describe("surfaceFamily for Daybreak Blue", () => {
  it.each([
    "openai.gpt-daybreak-blue-5.6-sol",
    "us.openai.gpt-daybreak-blue-5.6-sol",
    "global.openai.gpt-daybreak-blue-5.6-sol",
    "OPENAI.GPT-DAYBREAK-BLUE-5.6-SOL",
  ])("names %s", (id) => {
    expect(surfaceFamily("some-preset", id)).toBe("daybreak-blue");
  });

  it("leaves other models to their preset, and Claude to its generation", () => {
    expect(surfaceFamily("some-preset", "openai.gpt-oss-120b")).toBe(
      "some-preset",
    );
    expect(surfaceFamily(undefined, "openai.gpt-5.6-sol")).toBeUndefined();
    expect(surfaceFamily("claude", "anthropic.claude-opus-5-5-v1:0")).toBe(
      "claude-5.5-generation",
    );
  });
});

describe("the info line for reasoningReplay", () => {
  const line = (value: FactValues["reasoningReplay"]) =>
    surfaceFactsLine("X", {
      provider: "p",
      api: "responses",
      rows: [row("s", { reasoningReplay: fact({ value }) })],
    });

  it("says so when reasoning must be sent back, and when it is recommended", () => {
    expect(line({ form: "items", need: "required" })).toBe(
      "Provider facts: X: reasoning must be sent back (items) (declared, read 2026-01-01)",
    );
    expect(line({ form: "details", need: "recommended" })).toContain(
      "sending reasoning back is recommended (details)",
    );
    expect(line({ form: "content", need: "refused" })).toContain(
      "reasoning sent back is refused (content)",
    );
  });

  it("stays quiet for a surface that merely accepts it, or sends none", () => {
    expect(line({ form: "items", need: "accepted" })).toBeUndefined();
    expect(line({ form: "none", need: "required" })).toBeUndefined();
  });
});

describe("check-surface-facts.mjs on reasoningReplay", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "surface-facts-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const script = path.resolve(
    __dirname,
    "..",
    "..",
    "scripts",
    "ci",
    "check-surface-facts.mjs",
  );
  let n = 0;
  const check = (value: unknown) => {
    const file = path.join(dir, `f-${n++}.json`);
    writeFileSync(
      file,
      JSON.stringify({
        schemaVersion: 1,
        rows: [
          {
            id: "r",
            provider: "p",
            engine: "*",
            api: "a",
            facts: {
              reasoningReplay: {
                value,
                level: "declared",
                source: "s",
                readOn: "2026-12-29",
              },
            },
          },
        ],
      }),
    );
    return spawnSync("node", [script, file], { encoding: "utf8" });
  };

  it("accepts every combination of a known form and a known stance", () => {
    for (const form of REASONING_REPLAY_FORMS) {
      for (const need of REASONING_REPLAY_NEEDS) {
        expect(check({ form, need }).status).toBe(0);
      }
    }
  });

  it("refuses an unknown form, an unknown stance and a bare string", () => {
    expect(check({ form: "blob", need: "required" }).stderr).toContain(
      "reasoningReplay.form must be one of",
    );
    expect(check({ form: "items", need: "maybe" }).stderr).toContain(
      "reasoningReplay.need must be one of",
    );
    const bare = check("items");
    expect(bare.stderr).toContain("must be {form, need}");
    expect(bare.status).toBe(1);
  });
});
