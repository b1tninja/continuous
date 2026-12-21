import type { ChatMessage, PromptLog } from "core";
import { lsTool } from "core/tools/definitions/ls";
import { readFileTool } from "core/tools/definitions/readFile";
import { interceptSystemToolCalls } from "core/tools/systemMessageTools/interceptSystemToolCalls";
import { SystemMessageToolCodeblocksFramework } from "core/tools/systemMessageTools/toolCodeblocks";
import { renderChatMessage } from "core/util/messageContent";
import { describe, expect, it } from "vitest";
import { createMockStore, getEmptyRootState } from "../../util/test/mockStore";
import { selectPendingToolCalls } from "../selectors/selectToolCalls";
import { setToolGenerated, streamUpdate } from "../slices/sessionSlice";
import { AppThunkDispatch, RootState } from "../store";
import { refuseUnreadableTextToolCalls } from "./refuseUnreadableTextToolCalls";

const TOOLS = [readFileTool, lsTool];

/**
 * A reply in the text tool format, streamed in small pieces through the
 * interceptor and the real session reducer, its calls then marked generated
 * as streamNormalInput does.
 */
async function streamReply(raw: string, pieceSize: number) {
  const state = getEmptyRootState();
  state.session.history = [
    { message: { id: "u1", role: "user", content: "Go" }, contextItems: [] },
  ];
  state.session.isStreaming = true;
  const store = createMockStore(state);
  async function* pieces(): AsyncGenerator<
    ChatMessage[],
    PromptLog | undefined
  > {
    for (let i = 0; i < raw.length; i += pieceSize) {
      yield [{ role: "assistant", content: raw.slice(i, i + pieceSize) }];
    }
    return undefined;
  }
  for await (const chunk of interceptSystemToolCalls(
    pieces(),
    new AbortController(),
    new SystemMessageToolCodeblocksFramework(),
    TOOLS,
  )) {
    store.dispatch(streamUpdate(chunk));
  }
  for (const call of replyCalls(store)) {
    store.dispatch(
      setToolGenerated({ toolCallId: call.toolCallId, tools: TOOLS }),
    );
  }
  return store;
}

function replyCalls(store: ReturnType<typeof createMockStore>) {
  const item = (store.getState() as RootState).session.history.at(-1);
  return item?.toolCallStates ?? [];
}

describe("refuseUnreadableTextToolCalls", () => {
  for (const pieceSize of [1, 4, 9]) {
    it(`answers Nova Lite's nameless ls value and runs the two read_file calls (pieces of ${pieceSize})`, async () => {
      // us.amazon.nova-lite-v1:0 on Bedrock, three calls, verbatim
      const store = await streamReply(
        "```tool\nTOOL_NAME: read_file\nTOOL_ARG: README.md\nEND_ARG\n```\n```tool\nTOOL_NAME: read_file\nTOOL_ARG: NOTES.md\nEND_ARG\n```\n```tool\nTOOL_NAME: ls\nTOOL_ARG: src\nEND_ARG\n```",
        pieceSize,
      );
      const refused = refuseUnreadableTextToolCalls(
        store.dispatch as AppThunkDispatch,
        selectPendingToolCalls(store.getState() as RootState),
      );
      expect(refused.map((c) => c.toolCall.function.name)).toEqual(["ls"]);

      const item = (store.getState() as RootState).session.history.at(-1)!;
      const states = item.toolCallStates!;
      expect(
        states.map((s) => [s.toolCall.function.name, s.status, s.parsedArgs]),
      ).toEqual([
        ["read_file", "generated", { filepath: "README.md" }],
        ["read_file", "generated", { filepath: "NOTES.md" }],
        // Cleared: the next request shows the call, not the parser's note
        ["ls", "errored", {}],
      ]);
      expect(new Set(states.map((s) => s.toolCallId)).size).toBe(3);
      const output = states[2].output!;
      expect(output).toHaveLength(1);
      expect(output[0].name).toBe("Tool call not read");
      expect(output[0].content).toContain(
        'The ls call was not run: the line "TOOL_ARG: src" gives a value without the name of the parameter it is for',
      );
      expect(output[0].content).toContain("BEGIN_ARG: dirPath");
      // The assistant message carries the cleared call too
      const lsCall =
        item.message.role === "assistant" && item.message.toolCalls![2];
      expect(lsCall && lsCall.function?.arguments).toBe("{}");
      // Nothing of the calls leaked into the reply's text
      expect(renderChatMessage(item.message)).not.toContain("END_ARG");
    });
  }

  it("refuses a call with no name and leaves the call before it alone", async () => {
    const store = await streamReply(
      "```tool\nTOOL_NAME: ls\nBEGIN_ARG: dirPath\nsrc\nEND_ARG\n```\n```tool\nTOOL_NAME:\n```",
      3,
    );
    const refused = refuseUnreadableTextToolCalls(
      store.dispatch as AppThunkDispatch,
      selectPendingToolCalls(store.getState() as RootState),
    );
    const states = (store.getState() as RootState).session.history.at(
      -1,
    )!.toolCallStates!;
    expect(states.map((s) => [s.toolCall.function.name, s.status])).toEqual([
      ["ls", "generated"],
      ["", "errored"],
    ]);
    expect(states[0].parsedArgs).toEqual({ dirPath: "src" });
    expect(refused).toHaveLength(1);
  });
});
