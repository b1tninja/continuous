import { describe, expect, test } from "vitest";

import type { ToolCallDelta } from "..";
import {
  matchStreamedToolCall,
  type StreamedCallKey,
} from "../tools/streamedToolCalls";
import { fromResponsesChunk } from "./openaiTypeConverters.js";

function deltas(events: any[]): ToolCallDelta[] {
  return events.flatMap((e) => {
    const m = fromResponsesChunk(e);
    const list = m === undefined ? [] : Array.isArray(m) ? m : [m];
    return list.flatMap(
      (x) => (x.role === "assistant" ? x.toolCalls : []) ?? [],
    );
  });
}

/** The merge the IDE reducer and the CLI make, by the shared matcher. */
function assemble(all: ToolCallDelta[]) {
  const calls: (StreamedCallKey & { args: string })[] = [];
  for (const d of all) {
    const { at } = matchStreamedToolCall(d, calls);
    const name = d.function?.name ?? "";
    const args = d.function?.arguments ?? "";
    if (at < 0) {
      calls.push({ id: d.id ?? "", index: d.index, name, args });
    } else {
      calls[at].args += args;
      if (calls[at].index === undefined) calls[at].index = d.index;
    }
  }
  return calls.map((c) => ({ id: c.id, name: c.name, args: c.args }));
}

// Event shapes from the OpenAI SDK's ResponseOutputItemAddedEvent and
// ResponseFunctionCallArgumentsDeltaEvent: the delta has item_id,
// output_index and delta, and no item.
const added = (
  output_index: number,
  id: string,
  call_id: string,
  name: string,
) => ({
  type: "response.output_item.added",
  output_index,
  sequence_number: 1,
  item: {
    type: "function_call",
    id,
    call_id,
    name,
    arguments: "",
    status: "in_progress",
  },
});
const argDelta = (output_index: number, item_id: string, delta: string) => ({
  type: "response.function_call_arguments.delta",
  output_index,
  item_id,
  delta,
  sequence_number: 2,
});

describe("Responses API argument deltas", () => {
  test("an argument delta names no call and no id, only its output index", () => {
    const out = deltas([
      added(1, "fc_1", "call_1", "read_file"),
      argDelta(1, "fc_1", '{"path"'),
    ]);
    expect(out[1].id ?? "").toBe("");
    expect(out[1].function?.name ?? "").toBe("");
    expect(out[1].index).toBe(out[0].index);
    expect(out[0].index).toBe(1);
  });

  test("two interleaved calls keep their arguments apart", () => {
    const out = assemble(
      deltas([
        {
          type: "response.output_item.added",
          output_index: 0,
          sequence_number: 0,
          item: { type: "reasoning", id: "rs_1", summary: [] },
        },
        added(1, "fc_a", "call_a", "read_file"),
        added(2, "fc_b", "call_b", "run_command"),
        argDelta(1, "fc_a", '{"path":'),
        argDelta(2, "fc_b", '{"command":'),
        argDelta(1, "fc_a", '"a.ts"}'),
        argDelta(2, "fc_b", '"ls"}'),
      ]),
    );
    expect(out).toEqual([
      { id: "call_a", name: "read_file", args: '{"path":"a.ts"}' },
      { id: "call_b", name: "run_command", args: '{"command":"ls"}' },
    ]);
  });
});
