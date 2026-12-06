import { renderEnvironment } from "core/util/environmentPrompt.js";
import { describe, expect, it, vi } from "vitest";

import { scenarioSnapshot } from "../stream/segmentScenarios.js";

import { doctorCommand } from "./doctor.js";
import { doctorEnvCommand } from "./doctorEnv.js";

const SNAPSHOT = scenarioSnapshot("2026-11-12");

async function run(options: Parameters<typeof doctorEnvCommand>[0]) {
  const lines: string[] = [];
  const code = await doctorEnvCommand({
    snapshot: SNAPSHOT,
    ...options,
    write: (l) => lines.push(l),
  });
  return { code, text: lines.join("\n") };
}

describe("continuous doctor env (ENV28)", () => {
  it("prints the three texts the request carries and the field table", async () => {
    const { code, text } = await run({ detail: "standard" });
    expect(code).toBe(0);
    const d = renderEnvironment(SNAPSHOT, {
      surface: "cli",
      detail: "standard",
    });
    for (const piece of [d.systemLine, d.toolSentence, d.firstMessageBlock]) {
      for (const line of piece.split("\n")) expect(text).toContain(line);
    }
    expect(text).toContain("Field");
    expect(text).toMatch(/user name\s+-\s+never/i);
    expect(text).toContain(
      "Nothing was sent to a model or the network to produce this.",
    );
    expect(text).not.toContain("/home/dev");
  });

  it("--json gives the renderer's object", async () => {
    const { code, text } = await run({ json: true, detail: "full" });
    expect(code).toBe(0);
    const out = JSON.parse(text);
    const d = renderEnvironment(SNAPSHOT, { surface: "cli", detail: "full" });
    expect(out).toMatchObject({
      surface: "cli",
      detail: "full",
      systemLine: d.systemLine,
      toolSentence: d.toolSentence,
      firstMessageBlock: d.firstMessageBlock,
      hash: d.hash,
      sessionHash: d.sessionHash,
    });
    expect(out.fields).toEqual(d.fieldReport);
  });

  it("lists what is appended to a later message at each level", async () => {
    const cli = await run({ detail: "standard" });
    expect(cli.text).toContain(
      "Appended to a later message, only when it changes",
    );
    expect(cli.text).toMatch(/running commands\s+appended notice\s+sent/);
    expect(cli.text).toMatch(/editor state\s+-\s+off/);
    const ide = await run({ surface: "ide-agent", detail: "standard" });
    expect(ide.text).toMatch(/editor state\s+appended notice\s+sent/);
    expect(ide.text).toMatch(/open tabs\s+-\s+off\s+detail: full sends it/);
    const full = await run({ surface: "ide-agent", detail: "full" });
    expect(full.text).toMatch(/open tabs\s+appended notice\s+sent/);
    const minimal = await run({ surface: "ide-agent", detail: "minimal" });
    expect(minimal.text).toMatch(/editor state\s+-\s+off/);
    expect(minimal.text).toMatch(/running commands\s+-\s+off/);
  });

  it("previews another surface and refuses unknown values", async () => {
    const ide = await run({ json: true, surface: "ide-agent" });
    expect(JSON.parse(ide.text).systemLine).toContain("workspace folder");
    expect((await run({ surface: "phone" })).code).toBe(1);
    expect((await run({ detail: "everything" })).code).toBe(1);
  });

  it("gathers this folder without the network, and is reached as doctor env", async () => {
    const fetchSpy = vi.mocked(global.fetch);
    fetchSpy.mockClear();
    const lines: string[] = [];
    const code = await doctorCommand("env", [], {
      write: (l) => lines.push(l),
      json: true,
    });
    expect(code).toBe(0);
    expect(JSON.parse(lines.join("\n")).firstMessageBlock).toContain(
      "Working folder:",
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("doctor env and the rollback switch", () => {
  it("says the disclosure is on, at which level and from where", async () => {
    const { text } = await run({});
    expect(text).toContain(
      "Environment disclosure: on, detail standard (from default)",
    );
    const json = JSON.parse((await run({ json: true })).text);
    expect(json.disclosure).toEqual({
      mode: "renderer",
      level: "standard",
      source: "default",
    });
  });

  it("says it is off and where that came from, and gathers nothing", async () => {
    vi.stubEnv("CONTINUOUS_ENV_DISCLOSURE", "legacy");
    try {
      const lines: string[] = [];
      // No snapshot given: a gather would read this folder's git
      const code = await doctorEnvCommand({ write: (l) => lines.push(l) });
      expect(code).toBe(0);
      expect(lines[0]).toBe(
        "Environment disclosure: off (from CONTINUOUS_ENV_DISCLOSURE=legacy)",
      );
      expect(lines.join("\n")).not.toContain("Working folder:");
      const json: string[] = [];
      await doctorEnvCommand({ json: true, write: (l) => json.push(l) });
      expect(JSON.parse(json.join("\n")).disclosure).toEqual({
        mode: "legacy",
        level: "off",
        source: "CONTINUOUS_ENV_DISCLOSURE=legacy",
      });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("names a value of the variable it does not understand", async () => {
    vi.stubEnv("CONTINUOUS_ENV_DISCLOSURE", "nope");
    try {
      const { text } = await run({});
      expect(text).toContain(
        "Ignored: CONTINUOUS_ENV_DISCLOSURE=nope (only legacy or off is understood)",
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
