import fs from "node:fs";
import path from "node:path";

import type { ChatMessage, ToolCallDelta } from "core";
import { describe, expect, it } from "vitest";
import { findAllCurToolCalls } from "../util";
import {
  ChatHistoryItemWithMessageId,
  sessionSlice,
  streamUpdate,
} from "./sessionSlice";

/**
 * Streams captured from real Bedrock models (core/test/fixtures/capturedStreams,
 * refreshed as CONTRIBUTING.md, "Live provider tests", says), replayed chunk by
 * chunk through the real reducer. What the live suites found true of real
 * providers (core/llm/llms/Bedrock.toolCallShapes.live.vitest.ts,
 * core/tools/systemMessageTools/textTools.live.vitest.ts) stays true here
 * without a network: every call has a name and arguments that parse.
 */
interface Captured {
  model: string;
  scenario: string;
  raw?: string;
  chunks: ChatMessage[];
}

const DIR = path.resolve(
  __dirname,
  "../../../../core/test/fixtures/capturedStreams",
);
const load = (file: string): Captured[] =>
  fs
    .readFileSync(path.join(DIR, file), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));

const REQUIRED: Record<string, string[]> = {
  read_file: ["filepath"],
  ls: ["dirPath"],
  grep_search: ["query"],
};

type State = ReturnType<typeof sessionSlice.reducer>;

function replay(chunks: ChatMessage[]) {
  let state = {
    ...sessionSlice.getInitialState(),
    history: [
      { message: { role: "user", content: "go", id: "u1" }, contextItems: [] },
    ] as ChatHistoryItemWithMessageId[],
    isStreaming: true,
  } as State;
  for (const chunk of chunks) {
    state = sessionSlice.reducer(state, streamUpdate([chunk]));
  }
  return findAllCurToolCalls(state.history).map((s) => ({
    name: s.toolCall.function.name,
    args: s.toolCall.function.arguments,
  }));
}

const startedCalls = (chunks: ChatMessage[]) =>
  chunks
    .flatMap((c) =>
      c.role === "assistant" ? (c.toolCalls ?? []) : ([] as ToolCallDelta[]),
    )
    .filter((d) => d.function?.name).length;

describe("captured native streams through the reducer", () => {
  const streams = load("native.jsonl");

  it.each(streams.map((s) => [`${s.model} | ${s.scenario}`, s] as const))(
    "%s: one call per call started, each with a name and its required arguments",
    (_name, stream) => {
      const calls = replay(stream.chunks);
      expect(calls.length).toBe(startedCalls(stream.chunks));
      expect(calls.length).toBeGreaterThan(0);
      for (const call of calls) {
        expect(call.name, "a call without a name").not.toBe("");
        const args = JSON.parse(call.args);
        expect(typeof args).toBe("object");
        for (const key of REQUIRED[call.name] ?? []) {
          expect(args, `${call.name} arguments ${call.args}`).toHaveProperty(
            key,
          );
        }
      }
    },
  );
});

describe("captured text-format streams through the reducer", () => {
  const streams = load("text.jsonl");

  it.each(streams.map((s) => [`${s.model} | ${s.scenario}`, s] as const))(
    "%s: no call without a name, arguments parse",
    (_name, stream) => {
      const calls = replay(stream.chunks);
      expect(calls.length).toBe(startedCalls(stream.chunks));
      for (const call of calls) {
        expect(call.name, "a call without a name").not.toBe("");
        expect(typeof JSON.parse(call.args || "{}")).toBe("object");
      }
    },
  );
});
