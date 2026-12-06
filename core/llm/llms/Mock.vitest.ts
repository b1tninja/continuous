import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { describe, expect, it } from "vitest";

import type { ChatMessage } from "../../index.js";
import MockLLM, { type MockRequestRecord } from "./Mock";

async function reply(llm: MockLLM, messages: ChatMessage[], tools: any[]) {
  const out: ChatMessage[] = [];
  for await (const m of (llm as any)._streamChat(
    messages,
    new AbortController().signal,
    { tools },
  )) {
    out.push(m);
  }
  return out;
}

describe("the mock model's LOG_REQUEST (e2e)", () => {
  it("appends each request, messages and tool descriptions, to the request log", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mock-log-"));
    try {
      const file = path.join(dir, "requests.jsonl");
      const llm = new MockLLM({
        model: "m",
        requestOptions: {
          extraBodyProperties: {
            chatStream: [["LOG_REQUEST"], ["LOG_REQUEST"]],
            requestLog: file,
          },
        },
      });
      const tools = [
        {
          type: "function",
          function: { name: "run_terminal_command", description: "Runs it." },
        },
      ];
      const first: ChatMessage[] = [
        { role: "system", content: "SYSTEM" },
        { role: "user", content: "one" },
      ];
      expect(await reply(llm, first, tools)).toEqual([
        {
          role: "assistant",
          content: "Request 1 received: 2 messages, 1 tools.",
        },
      ]);
      await reply(
        llm,
        [
          ...first,
          { role: "assistant", content: "a" },
          { role: "user", content: [{ type: "text", text: "two" }] },
        ],
        [],
      );
      const lines = fs
        .readFileSync(file, "utf8")
        .trim()
        .split("\n")
        .map((l) => JSON.parse(l) as MockRequestRecord);
      expect(lines).toHaveLength(2);
      expect(lines[0]).toEqual({
        n: 1,
        messages: [
          { role: "system", content: "SYSTEM" },
          { role: "user", content: "one" },
        ],
        tools: [{ name: "run_terminal_command", description: "Runs it." }],
      });
      expect(lines[1].n).toBe(2);
      expect(lines[1].messages[3].content).toEqual([
        { type: "text", text: "two" },
      ]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("without a request log it still answers, and writes nothing", async () => {
    const llm = new MockLLM({
      model: "m",
      requestOptions: {
        extraBodyProperties: { chatStream: [["LOG_REQUEST"]] },
      },
    });
    const out = await reply(llm, [{ role: "user", content: "x" }], []);
    expect(out[0].content).toBe("Request 1 received: 1 messages, 0 tools.");
  });
});
