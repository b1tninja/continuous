import type { ModelConfig } from "@continuedev/config-yaml";

import { safeStderr } from "../init.js";
import { services } from "../services/index.js";
import { checksForModel } from "../util/serverFactsChecks.js";

/**
 * The active model's settings that disagree with what its local server last
 * reported (core/llm/configChecks.ts), on stderr, once per run, most severe
 * first. Reads the stored facts only: asks nothing, never blocks, never
 * throws, never edits the config. `continuous facts --refresh` asks the
 * server again.
 */
export function printModelConfigNotice(): void {
  try {
    const model = services.model.getState().model as ModelConfig | null;
    if (!model) return;
    for (const check of checksForModel(model).slice(0, 3)) {
      safeStderr(`${model.name ?? model.model}: ${check.text}\n`);
    }
  } catch {
    // A notice is optional.
  }
}
