import fs from "node:fs";
import path from "node:path";

import { beforeEach, describe, expect, test, vi } from "vitest";

// _streamChat reads the body through streamResponse; one finished reply.
vi.mock("@continuedev/fetch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@continuedev/fetch")>()),
  streamResponse: async function* () {
    yield '{"message":{"role":"assistant","content":"ok"},"done":true}\n';
  },
}));

import { CompletionOptions, LLMOptions } from "../../index.js";
import { reasoningOptionsForEffort } from "../../util/modelUse.js";
import Ollama from "./Ollama.js";
import { resetThinkRefused } from "./ollamaThink.js";

const show = (name: string) =>
  JSON.parse(
    fs.readFileSync(
      path.join(__dirname, "..", "__fixtures__", "ollama", name),
      "utf8",
    ),
  );

/**
 * An Ollama whose server answers `/api/show` with `shown`, and refuses
 * `think: true` as Ollama does for a model without the capability when
 * `refuses` is set.
 */
function createOllama(
  model: string,
  shown: unknown,
  refuses = false,
  options: Partial<LLMOptions> = {},
) {
  const chats: any[] = [];
  const ollama = new Ollama({ model, ...options });
  (ollama as any).fetch = async (url: URL, init: { body?: string }) => {
    const body = init.body ? JSON.parse(init.body) : undefined;
    if (url.pathname === "/api/show") {
      return { status: 200, ok: true, json: async () => shown };
    }
    if (url.pathname === "/api/chat") {
      chats.push(body);
      if (refuses && body.think) {
        throw new Error(
          `HTTP 400 Bad Request from http://localhost:11434/api/chat\n\n{"error":"\\"${model}\\" does not support thinking"}`,
        );
      }
    }
    return { status: 200, ok: true, json: async () => ({}) };
  };
  return { ollama, chats };
}

async function chat(ollama: Ollama, options: Partial<CompletionOptions>) {
  for await (const _ of (ollama as any)._streamChat(
    [{ role: "user", content: "hi" }],
    new AbortController().signal,
    { model: ollama.model, stream: true, ...options },
  )) {
    // drain
  }
}

beforeEach(() => resetThinkRefused());

describe("Ollama's native think", () => {
  test("says nothing when the request says nothing", async () => {
    const { ollama, chats } = createOllama("qwen3:8b", show("show-qwen3.json"));
    await chat(ollama, {});
    expect(chats[0].think).toBeUndefined();
  });

  test("sends gpt-oss the level it names", async () => {
    const { ollama, chats } = createOllama(
      "gpt-oss:20b",
      show("show-gpt-oss.json"),
    );
    await chat(ollama, reasoningOptionsForEffort("high")!);
    await chat(ollama, reasoningOptionsForEffort("low")!);
    await chat(ollama, { reasoning: true });
    expect(chats.map((c) => c.think)).toEqual(["high", "low", "medium"]);
  });

  test("does not send gpt-oss off, which it cannot do", async () => {
    const { ollama, chats } = createOllama(
      "gpt-oss:20b",
      show("show-gpt-oss.json"),
    );
    await chat(ollama, { reasoning: false });
    expect(chats[0].think).toBeUndefined();
  });

  test("sends an on-or-off model true or false", async () => {
    const { ollama, chats } = createOllama("qwen3:8b", show("show-qwen3.json"));
    await chat(ollama, reasoningOptionsForEffort("medium")!);
    await chat(ollama, { reasoning: false });
    expect(chats.map((c) => c.think)).toEqual([true, false]);
  });

  test("never sends think: true to a model without the capability", async () => {
    // "qwen3.5" matches the rules' thinking names; /api/show says otherwise
    const { ollama, chats } = createOllama(
      "qwen3.5-custom:latest",
      show("show-llama3.json"),
    );
    await chat(ollama, { reasoning: true });
    expect(chats[0].think).toBeUndefined();
  });

  test("retries once without think on a 400, and remembers", async () => {
    // /api/show said nothing (an older server)
    const { ollama, chats } = createOllama("qwen3.5:9b", {}, true);
    await chat(ollama, { reasoning: true });
    expect(chats.map((c) => c.think)).toEqual([true, undefined]);
    await chat(ollama, { reasoning: true });
    expect(chats.map((c) => c.think)).toEqual([true, undefined, undefined]);
  });

  test("a 400 for another reason is not retried", async () => {
    const ollama = new Ollama({ model: "qwen3:8b" });
    let calls = 0;
    (ollama as any).fetch = async (url: URL) => {
      if (url.pathname === "/api/show") {
        return { status: 200, ok: true, json: async () => ({}) };
      }
      if (url.pathname !== "/api/chat") {
        return { status: 200, ok: true, json: async () => ({}) };
      }
      calls++;
      throw new Error("HTTP 400 Bad Request from x\n\nmodel not found");
    };
    await expect(chat(ollama, { reasoning: true })).rejects.toThrow(
      /model not found/,
    );
    expect(calls).toBe(1);
  });
});
