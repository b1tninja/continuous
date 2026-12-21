import { afterEach, describe, expect, it, vi } from "vitest";

import { loadMcpPromptContents, type PromptTextCache } from "./promptContents";

afterEach(() => {
  vi.useRealTimers();
});

describe("MCP prompt text read during a config load", () => {
  it("a server that never answers costs the bound once, not a minute per server in turn", async () => {
    vi.useFakeTimers();
    const asked: string[] = [];
    const fetchText = (server: string, prompt: string) => {
      asked.push(server);
      // b and c hang (a CPU-starved or wedged server); a answers
      return server === "a"
        ? Promise.resolve(`${prompt} text`)
        : new Promise<string>(() => {});
    };
    const servers = [
      { name: "b", prompts: [{ name: "p" }] },
      { name: "c", prompts: [{ name: "p" }] },
      { name: "a", prompts: [{ name: "p" }] },
    ];
    let done = false;
    const loading = loadMcpPromptContents(
      servers,
      fetchText,
      new Map(),
      5_000,
    ).then((text) => {
      done = true;
      return text;
    });
    await vi.advanceTimersByTimeAsync(0);
    // Every server is asked at once
    expect(asked.sort()).toEqual(["a", "b", "c"]);
    await vi.advanceTimersByTimeAsync(5_001);
    expect(done).toBe(true);
    const text = await loading;
    expect(text("a", "p")).toBe("p text");
    expect(text("b", "p")).toBeUndefined();
  });

  it("a held or slow server answers with the text it gave last time", async () => {
    vi.useFakeTimers();
    const cache: PromptTextCache = new Map();
    const first = await loadMcpPromptContents(
      [{ name: "b", prompts: [{ name: "p" }] }],
      async () => "first text",
      cache,
      5_000,
    );
    expect(first("b", "p")).toBe("first text");

    const fetchText = vi.fn(() => new Promise<string>(() => {}));
    const held = await loadMcpPromptContents(
      [{ name: "b", held: true, prompts: [{ name: "p" }] }],
      fetchText,
      cache,
      5_000,
    );
    // Reconnecting: not asked, offered as it was
    expect(fetchText).not.toHaveBeenCalled();
    expect(held("b", "p")).toBe("first text");

    const slow = loadMcpPromptContents(
      [{ name: "b", prompts: [{ name: "p" }] }],
      fetchText,
      cache,
      5_000,
    );
    await vi.advanceTimersByTimeAsync(5_001);
    expect((await slow)("b", "p")).toBe("first text");
  });
});
