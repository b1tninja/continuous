import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import MockLLM from "../llm/llms/Mock";
import { modelAvailability } from "../llm/modelAvailability";
import { testConfigHandler, testIde } from "../test/fixtures";
import { localPathToUri } from "../util/pathToUri";
import { CompletionProvider } from "./CompletionProvider";

// A folder of its own: the shared test workspace is reset by other files
let dir = "";

describe("Tab on a model server that is down", () => {
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "down-tab-"));
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("stops sending requests, unless asked by hand", async () => {
    const llm = new MockLLM({ model: "down" });
    const streamComplete = vi
      .spyOn(llm, "streamComplete")
      .mockImplementation(async function* () {
        throw Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:1"), {
          code: "ECONNREFUSED",
        });
      });
    const shown = vi.fn();
    const provider = new CompletionProvider(
      testConfigHandler,
      testIde,
      async () => llm,
      shown,
      async () => [],
    );

    let line = 0;
    const tab = (force: boolean) => {
      // A new file each time, so no pending request or cache entry is reused
      const file = path.join(dir, `down${++line}.ts`);
      fs.writeFileSync(file, `function f${line}() {\n  \n}\n`);
      return provider.provideInlineCompletionItems(
        {
          isUntitledFile: false,
          completionId: `down-${line}`,
          filepath: localPathToUri(file),
          pos: { line: 1, character: 2 },
          recentlyEditedRanges: [],
          recentlyVisitedRanges: [],
        },
        undefined,
        force,
      );
    };

    await tab(true);
    expect(streamComplete).toHaveBeenCalledTimes(1);
    expect(modelAvailability.isPaused(llm)).toBe(true);

    // Typing (not forced): nothing is sent while the model is paused
    await tab(false);
    expect(streamComplete).toHaveBeenCalledTimes(1);

    await tab(true);
    expect(streamComplete).toHaveBeenCalledTimes(2);

    // Left to the availability notice, not shown as an autocomplete error
    expect(shown).not.toHaveBeenCalled();
  });
});
