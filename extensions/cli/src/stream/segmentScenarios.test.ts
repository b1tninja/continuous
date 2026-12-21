import * as os from "os";
import * as path from "path";

import { describe, expect, it } from "vitest";

import { SCENARIO_DIR, scenarioDirFor } from "./segmentScenarios.js";

describe("the scenario folder", () => {
  it("differs between workers, so one worker's AGENTS.md edit cannot reach another", () => {
    expect(scenarioDirFor(1001)).not.toBe(scenarioDirFor(1002));
  });

  it("is this worker's own, under the temp folder", () => {
    expect(SCENARIO_DIR).toBe(scenarioDirFor(process.pid));
    expect(path.basename(SCENARIO_DIR)).toContain(String(process.pid));
    expect(path.relative(os.tmpdir(), SCENARIO_DIR).startsWith("..")).toBe(
      false,
    );
  });
});
