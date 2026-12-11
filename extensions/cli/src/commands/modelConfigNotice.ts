import type { ModelConfig } from "@continuedev/config-yaml";

import { safeStderr } from "../init.js";
import { services } from "../services/index.js";
import {
  checksForModel,
  refreshModelServerFacts,
} from "../util/serverFactsChecks.js";

/**
 * The active model's settings that disagree with what its local server last
 * reported (core/llm/configChecks.ts), on stderr, once per run, most severe
 * first, from the stored facts. Then, in the background, the server is asked
 * again (GETs to its status endpoints, three seconds each), so the facts cn
 * sizes requests with stay fresh: without it they age out after 7 days and
 * the window falls back to the default. Never blocks, never throws, never
 * edits the config.
 */
export function printModelConfigNotice(): void {
  try {
    const model = services.model.getState().model as ModelConfig | null;
    if (!model) return;
    for (const check of checksForModel(model).slice(0, 3)) {
      safeStderr(`${model.name ?? model.model}: ${check.text}\n`);
    }
    void refreshModelServerFacts(model);
  } catch {
    // A notice is optional.
  }
}
