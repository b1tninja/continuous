import type { ChatMessage, ModelDescription } from "core";
import { describe, expect, it } from "vitest";
import {
  keyChanges,
  promptCacheKey,
  type PromptCacheKeyExtras,
} from "./cacheSafeguards";

const sonnet: ModelDescription = {
  title: "Sonnet",
  provider: "anthropic",
  model: "claude-sonnet-4-6",
  underlyingProviderName: "anthropic",
};
const messages: ChatMessage[] = [{ role: "user", content: "hi" }];

const key = (options?: PromptCacheKeyExtras["options"]) =>
  promptCacheKey(sonnet, ["read_file"], "sys", messages, { options });

describe("miss key: speed and web search (C81)", () => {
  it("names a change of speed", () => {
    const causes = keyChanges(key({}), key({ speed: "fast" }));
    expect(causes).toEqual([
      "the speed setting changed to fast (each speed keeps its own cache)",
    ]);
    expect(keyChanges(key({ speed: "fast" }), key({}))).toEqual([
      "the speed setting changed to standard (each speed keeps its own cache)",
    ]);
  });

  it("names web search or citations being turned on and off", () => {
    expect(keyChanges(key({}), key({ webTools: true }))).toEqual([
      "web search or citations was turned on",
    ]);
    expect(keyChanges(key({ webTools: true }), key({}))).toEqual([
      "web search or citations was turned off",
    ]);
  });

  it("says nothing when neither changed", () => {
    expect(
      keyChanges(
        key({ speed: "fast", webTools: true }),
        key({ speed: "fast", webTools: true }),
      ),
    ).toEqual([]);
  });

  it("says nothing for a key made before the parts existed", () => {
    const old = key({ speed: "fast" });
    delete old.speed;
    delete old.webTools;
    expect(keyChanges(old, key({ speed: "fast", webTools: true }))).toEqual([]);
  });

  it("says nothing for a key made without options", () => {
    const bare = promptCacheKey(sonnet, ["read_file"], "sys", messages);
    expect(keyChanges(bare, key({ speed: "fast" }))).toEqual([]);
  });

  it("lists them with the other causes", () => {
    expect(
      keyChanges(key({}), key({ reasoning: true, speed: "fast" })),
    ).toEqual([
      "the reasoning effort or thinking settings changed",
      "the speed setting changed to fast (each speed keeps its own cache)",
    ]);
  });
});
