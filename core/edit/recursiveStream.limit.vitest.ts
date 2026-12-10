import { describe, expect, it } from "vitest";
import { runawayOutputLimit } from "../llm/outputLimit";
import { recursiveStream } from "./recursiveStream";

const LOCAL = "http://127.0.0.1:8088/v1/";

/** A model that streams `pieces`, one token or so each. */
function fakeLlm(pieces: string[], extra: Record<string, unknown>) {
  return {
    model: "qwen4-35b-a3b",
    underlyingProviderName: "openai",
    completionOptions: {},
    streamChat: async function* () {
      for (const content of pieces) yield { role: "assistant", content };
    },
    ...extra,
  } as any;
}

async function apply(llm: any): Promise<number> {
  let received = 0;
  for await (const _ of recursiveStream(
    llm,
    new AbortController(),
    "apply",
    [{ role: "user", content: "edit" }],
    undefined,
  )) {
    received++;
  }
  return received;
}

const words = (n: number) => Array.from({ length: n }, () => " value");

describe("the apply step's output limit", () => {
  it("comes from the window on a local server that is sent no limit", () => {
    expect(
      runawayOutputLimit({ apiBase: LOCAL, contextLength: 1_048_576 }),
    ).toBe(131_072);
    expect(runawayOutputLimit({ apiBase: LOCAL, contextLength: 200_000 })).toBe(
      50_000,
    );
    expect(runawayOutputLimit({ apiBase: LOCAL, maxTokens: 8000 })).toBe(8000);
    expect(
      runawayOutputLimit({
        apiBase: "https://api.openai.com/v1/",
        contextLength: 1_048_576,
      }),
    ).toBe(4096);
  });

  it("lets a local model write a long edit piece by piece", async () => {
    // Counted one piece at a time this was over twice its size and stopped
    const llm = fakeLlm(words(20_000), {
      apiBase: LOCAL,
      contextLength: 1_048_576,
    });
    await expect(apply(llm)).resolves.toBe(20_000);
  });

  it("still stops a reply that runs past a configured limit", async () => {
    const llm = fakeLlm(words(5_000), {
      completionOptions: { maxTokens: 1000 },
    });
    await expect(apply(llm)).rejects.toThrow("Token limit reached");
  });
});
