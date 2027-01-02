import type { ChatHistoryItem } from "core/index.js";
import { describe, expect, it } from "vitest";

import {
  formatMemorySection,
  memoryReport,
  processMemory,
} from "./memorySection.js";

const MB = 1024 * 1024;
const proc = {
  rss: 200 * MB,
  heapUsed: 80 * MB,
  external: 4 * MB,
  arrayBuffers: 2 * MB,
  freeMemory: 4096 * MB,
  totalMemory: 16384 * MB,
};

const history = [
  {
    message: { role: "system", content: "notice on screen" },
    contextItems: [],
  },
  { message: { role: "user", content: "u".repeat(1024) }, contextItems: [] },
  {
    message: { role: "assistant", content: "" },
    contextItems: [],
    toolCallStates: [
      {
        toolCallId: "1",
        toolCall: {
          id: "1",
          type: "function",
          function: { name: "Read", arguments: "{}" },
        },
        status: "done",
        parsedArgs: {},
        output: [{ name: "r", description: "r", content: "o".repeat(3072) }],
      },
    ],
  },
] as ChatHistoryItem[];

describe("memory section", () => {
  it("shows the history's bytes by category and the process figures", () => {
    expect(formatMemorySection(memoryReport(history, proc))).toEqual([
      "Memory: 4 KB of text in 2 items of this session",
      "  Tool output                        3 KB   75%",
      "  Your messages and summaries        1 KB   25%",
      "  Largest item: 3 KB, a reply with tool calls (item 2)",
      "  Process: 200 MB resident, 80 MB heap used, 4.0 MB external, 2.0 MB array buffers",
      "  System: 4.0 GB free of 16.0 GB",
    ]);
  });

  it("handles an empty session and warns past the session budget", () => {
    const empty = memoryReport([], proc);
    expect(formatMemorySection(empty)[0]).toBe(
      "Memory: 0 bytes of text in 0 items of this session",
    );
    const big = {
      ...empty,
      history: { ...empty.history, totalBytes: 60 * MB },
    };
    expect(formatMemorySection(big).join("\n")).toContain(
      "Past the 50 MB session budget",
    );
  });

  it("reads this process", () => {
    expect(processMemory().rss).toBeGreaterThan(0);
  });
});
