import { describe, expect, it } from "vitest";
// The GUI does not depend on the llm-info package; the test reads its source
import { findLlmInfo } from "../../../../../packages/llm-info/src/index";
import { models } from "./models";

// A window written into the Add Model catalog is saved into the person's
// config and then overrides detection, so a stale copy here silently shrinks
// a model (Sonnet 4.6 was added at 200K when it has 1M). Each catalog entry
// that names a window must agree with the published data where there is any.
//
// Only for the providers whose windows are confirmed against the vendor's own
// pages (Anthropic's model overview, the Bedrock model cards). The rest of
// the catalog still has windows that disagree with published ones; a hosted
// provider may cap a window below the model's, so those need a decision per
// provider, not a bulk rewrite.
const CHECKED_PROVIDERS = ["anthropic", "bedrock", "bedrock-mantle"];

describe("the Add Model catalog's context windows", () => {
  it("agree with the published windows for Anthropic and Bedrock", () => {
    const mismatches: string[] = [];
    for (const [key, entry] of Object.entries(models)) {
      const params = entry.params as {
        model?: string;
        contextLength?: number;
      };
      if (!params.model || !params.contextLength) continue;
      for (const provider of (entry.providerOptions ?? []).filter((p) =>
        CHECKED_PROVIDERS.includes(p),
      )) {
        const published = findLlmInfo(params.model, provider)?.contextLength;
        if (published !== undefined && published !== params.contextLength) {
          mismatches.push(
            `${key} (${provider}): catalog ${params.contextLength}, published ${published}`,
          );
        }
      }
    }
    expect(mismatches).toEqual([]);
  });
});
