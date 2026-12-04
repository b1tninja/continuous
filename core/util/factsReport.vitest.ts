import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  buildFactsReport,
  FACTS_DOC,
  formatFactsReport,
} from "./factsReport.js";
import { recordProbe } from "./measuredFacts.js";
import { FACT_NAMES, type SurfaceRow } from "./surfaceFacts.js";

const tmp = () => join(mkdtempSync(join(tmpdir(), "fr-")), "facts.json");

describe("buildFactsReport", () => {
  it("lists every fact name, in order, and answers 'unspecified' when no layer knows one", () => {
    const r = buildFactsReport({
      provider: "no-such-provider",
      model: "no-such-model",
      now: "2026-11-20",
      measuredFile: tmp(),
    });
    expect(r.facts.map((f) => f.name)).toEqual(FACT_NAMES);
    expect(r.facts.every((f) => f.layer === "none")).toBe(true);
    expect(r.measured).toBe(false);
    const text = formatFactsReport(r).join("\n");
    expect(text).toContain("toolsHonoured: unspecified");
    expect(text).toContain("No local test of this endpoint was found");
    expect(text).toContain(FACTS_DOC);
  });

  it("shows the layer, level, source and date of a declared surface fact", () => {
    const r = buildFactsReport({
      provider: "ollama",
      model: "llama3.1",
      now: "2026-11-20",
      measuredFile: tmp(),
    });
    const choice = r.facts.find((f) => f.name === "toolChoice")!;
    expect(choice.layer).toBe("surface");
    expect(r.label).toBe("Ollama /v1");
    const line = formatFactsReport(r).find((l) => l.includes("toolChoice:"))!;
    expect(line).toContain("surface layer");
    expect(line).toContain("declared");
    expect(line).toContain(`read ${choice.readOn}`);
    expect(line).toContain(`source ${choice.source}`);
  });

  it("reads the local measured-facts file for the exact endpoint", () => {
    const file = tmp();
    for (let i = 0; i < 8; i++) {
      recordProbe(
        {
          provider: "ollama",
          apiBase: "http://box.lan:11434/v1",
          model: "m1",
          api: "openai-chat",
          outcome: "native",
          fingerprint: "fp",
          now: "2026-11-11",
        },
        file,
      );
    }
    const hit = buildFactsReport({
      provider: "ollama",
      model: "m1",
      apiBase: "http://box.lan:11434/v1",
      now: "2026-11-20",
      measuredFile: file,
    });
    expect(hit.measured).toBe(true);
    const honoured = hit.facts.find((f) => f.name === "toolsHonoured")!;
    expect(honoured.layer).toBe("measured");
    expect(honoured.value).toBe(true);
    expect(formatFactsReport(hit).join("\n")).toContain("measured 8/8");

    const other = buildFactsReport({
      provider: "ollama",
      model: "m1",
      apiBase: "http://other.lan:11434/v1",
      now: "2026-11-20",
      measuredFile: file,
    });
    expect(other.measured).toBe(false);
  });

  it("marks a fact past its expiry as stale", () => {
    const rows: SurfaceRow[] = [
      {
        id: "t",
        provider: "acme",
        engine: "*",
        api: "openai-chat",
        facts: {
          toolsHonoured: {
            value: false,
            level: "declared",
            source: "https://acme.example/docs",
            readOn: "2026-01-01",
            expires: "2026-06-01",
          },
        },
      },
    ];
    const r = buildFactsReport({
      provider: "acme",
      model: "m",
      now: "2026-11-20",
      measuredFile: tmp(),
      rows,
    });
    const f = r.facts.find((x) => x.name === "toolsHonoured")!;
    expect(f.stale).toBe(true);
    expect(formatFactsReport(r).join("\n")).toContain(
      "stale: shown, never acted on",
    );
  });
});
