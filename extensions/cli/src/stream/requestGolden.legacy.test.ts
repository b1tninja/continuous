import { createHash } from "crypto";
import { readFileSync, writeFileSync } from "fs";
import { join } from "path";

import { staticHashes } from "core/llm/promptSegments.js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { describeCliRequest } from "../promptSegments.js";

import {
  buildCliScenario,
  enterScenarioDir,
  normalize,
  SCENARIO_SETUP_TIMEOUT_MS,
  SCENARIOS,
} from "./segmentScenarios.js";

vi.mock("../services/ServiceContainer.js", () => ({
  serviceContainer: {
    get: vi.fn(async () => ({ config: { rules: [] } })),
    getSync: vi.fn(() => ({ value: undefined })),
    set: vi.fn(),
    on: vi.fn(),
    off: vi.fn(),
  },
}));

/**
 * The rollback switch (`CONTINUOUS_ENV_DISCLOSURE=legacy`, or
 * `environment.detail: off`): every CLI scenario, with a saved session
 * environment present, is built as before the environment disclosure. The
 * two files compared here are copies of main's requestGolden.json and
 * promptSegmentGolden.json from before the disclosure (9d4b6521a), not
 * regenerated. `LEGACY_GOLDEN_OUT=<dir>` writes what this run computed, to
 * diff against those files.
 */
const read = (file: string) =>
  JSON.parse(readFileSync(join(__dirname, file), "utf8"));

describe("with the disclosure off, CLI requests are main's bytes", () => {
  const requests: Record<string, string> = {};
  const segments: Record<string, Record<string, string>> = {};
  beforeAll(async () => {
    vi.stubEnv("CONTINUOUS_ENV_DISCLOSURE", "legacy");
    enterScenarioDir();
    for (const [name, base] of Object.entries(SCENARIOS)) {
      const spec = { ...base, legacy: true };
      const r = await buildCliScenario(spec);
      requests[name] = createHash("sha256")
        .update(
          normalize(JSON.stringify({ tools: r.tools, messages: r.messages })),
        )
        .digest("hex");
      segments[name] = staticHashes(
        describeCliRequest({
          systemMessage: r.systemMessage,
          tools: r.tools,
          environmentBlock: r.environmentBlock,
          taskListBlock: spec.taskListBlock,
          turnTail: spec.turnTail,
          history: spec.taskListBlock
            ? r.messages.slice(1, -1)
            : r.messages.slice(1),
          subagentPrompt: spec.subagentPrompt,
        }),
      );
    }
    const out = process.env.LEGACY_GOLDEN_OUT;
    if (out) {
      const json = (v: unknown) => JSON.stringify(v, null, 2) + "\n";
      writeFileSync(join(out, "cli-requestGolden.json"), json(requests));
      writeFileSync(join(out, "cli-promptSegmentGolden.json"), json(segments));
    }
  }, SCENARIO_SETUP_TIMEOUT_MS);
  afterAll(() => {
    vi.unstubAllEnvs();
  });

  it("every scenario's request hashes as on main", () => {
    expect(requests).toEqual(read("requestGolden.legacy.json"));
  });

  it("every scenario's static segments hash as on main", () => {
    expect(segments).toEqual(read("../promptSegmentGolden.legacy.json"));
  });
});
