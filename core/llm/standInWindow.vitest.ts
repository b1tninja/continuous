import { describe, expect, it } from "vitest";
import { ChatMessage } from "..";
import Msty from "./llms/Msty";
import Ollama from "./llms/Ollama";
import OpenAI from "./llms/OpenAI";

// A prompt far larger than the stand-in window (DEFAULT_CONTEXT_LENGTH, 128,000
// tokens), so compiling it fails
// with the context-window error whose wording depends on the stand-in flag.
const hugePrompt: ChatMessage[] = [
  { role: "user", content: "hello ".repeat(140_000) },
];
const STAND_IN_NOTE = "No published window is known for this model";

function failure(llm: { compileChatMessages: Function }): string {
  try {
    llm.compileChatMessages(hugePrompt, {});
  } catch (e) {
    return (e as Error).message;
  }
  throw new Error("compileChatMessages did not throw");
}

describe(
  "compileChatMessages and a window nobody published",
  { timeout: 60_000 },
  () => {
    const options = { model: "some-unpublished-model-xyz", apiKey: "k" };

    it("calls an openai model's window a stand-in", () => {
      const llm = new OpenAI({ ...options, apiBase: "http://127.0.0.1:9/v1" });
      expect(llm.contextLengthSource).toBe("unknown");
      expect(failure(llm)).toContain(STAND_IN_NOTE);
    });

    it.each([
      ["ollama", Ollama],
      ["msty", Msty],
    ])(
      "does not call %s's window a stand-in: it is the num_ctx sent",
      (_n, C) => {
        const llm = new C({ ...options, apiBase: "http://127.0.0.1:9/" });
        expect(llm.contextLengthSource).toBe("unknown");
        const message = failure(llm);
        expect(message).toContain("Not enough context");
        expect(message).not.toContain(STAND_IN_NOTE);
      },
    );
  },
);
