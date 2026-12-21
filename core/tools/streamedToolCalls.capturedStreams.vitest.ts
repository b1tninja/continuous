import { describe, expect, it } from "vitest";

import { ChatMessage, ToolCallDelta } from "../index";
import {
  argumentsObject,
  assembleStreamedCalls,
  nativeStreamProblems,
  textStreamReport,
} from "../test/assembleStreamedCalls";
import { loadCapturedStreams } from "../test/capturedStreams";
import { interceptSystemToolCalls } from "./systemMessageTools/interceptSystemToolCalls";
import { SystemMessageToolCodeblocksFramework } from "./systemMessageTools/toolCodeblocks";

/**
 * Offline replays of streams captured from real Bedrock models (see
 * core/test/fixtures/capturedStreams and CONTRIBUTING.md, "Live provider
 * tests"), through the shared matcher the IDE reducer and the CLI use. They
 * keep what the live suites (Bedrock.toolCallShapes.live.vitest.ts,
 * systemMessageTools/textTools.live.vitest.ts) found true without a network.
 */
const deltasOf = (chunks: { toolCalls?: ToolCallDelta[] }[]) =>
  chunks.flatMap((c) => c.toolCalls ?? []);

describe("captured native streams through the matcher", () => {
  const streams = loadCapturedStreams("native");

  it("has fixtures", () => {
    expect(streams.length).toBeGreaterThan(0);
  });

  it.each(streams.map((s) => [`${s.model} | ${s.scenario}`, s] as const))(
    "%s: every call has a name and arguments with the required keys",
    (_name, stream) => {
      const deltas = deltasOf(stream.chunks as never);
      expect(deltas.length).toBeGreaterThan(0);
      expect(nativeStreamProblems(deltas)).toEqual([]);
      const calls = assembleStreamedCalls(deltas);
      expect(calls.length).toBeGreaterThan(0);
      // The fixtures are three-call streams: none is merged into fewer
      // calls than the model started
      expect(calls.length).toBe(deltas.filter((d) => d.function?.name).length);
    },
  );
});

describe("captured text-format streams through the matcher", () => {
  const streams = loadCapturedStreams("text");

  it.each(streams.map((s) => [`${s.model} | ${s.scenario}`, s] as const))(
    "%s: no call without a name, arguments parse",
    (_name, stream) => {
      const calls = assembleStreamedCalls(deltasOf(stream.chunks as never));
      for (const call of calls) {
        expect(call.name, "a call without a name").not.toBe("");
        expect(argumentsObject(call.args), call.args).toBeDefined();
      }
    },
  );
});

describe("captured raw text replies through the parser", () => {
  const streams = loadCapturedStreams("text").filter((s) => s.raw);

  /** The raw reply in small pieces, as a stream delivers it. */
  async function* pieces(
    raw: string,
  ): AsyncGenerator<ChatMessage[], undefined> {
    for (let i = 0; i < raw.length; i += 7) {
      yield [{ role: "assistant", content: raw.slice(i, i + 7) }];
    }
    return undefined;
  }

  it.each(streams.map((s) => [`${s.model} | ${s.scenario}`, s] as const))(
    "%s: no call without a name",
    async (_name, stream) => {
      const deltas: ToolCallDelta[] = [];
      for await (const batch of interceptSystemToolCalls(
        pieces(stream.raw!),
        new AbortController(),
        new SystemMessageToolCodeblocksFramework(),
      )) {
        for (const m of batch) {
          if (m.role === "assistant") deltas.push(...(m.toolCalls ?? []));
        }
      }
      const report = textStreamReport(
        stream.raw!,
        assembleStreamedCalls(deltas),
      );
      // Calls lost to a format the parser does not read, and their arguments,
      // are the known failures textTools.live.vitest.ts reports; here only
      // what must never happen is asserted
      expect(report.nameless).toBe(0);
      expect(report.calls.length).toBeLessThanOrEqual(
        Math.max(report.markers, 1),
      );
    },
  );
});
