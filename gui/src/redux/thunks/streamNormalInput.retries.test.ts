/**
 * The two end-of-turn retries in streamNormalInput, end to end through the
 * real thunk, reducers and request build, with a faked model stream:
 *  - a filtered, empty reply to a tool result is asked again once without that
 *    result (gui/src/util/filterQuarantine.ts)
 *  - a reply that names its next step and stops with no tool call is asked
 *    once to carry on (nudgeAnnouncedStep.ts)
 */
import type { ModelDescription, PromptLog } from "core";
import { serializeTool } from "core/tools";
import { grepSearchTool } from "core/tools/definitions";
import { ACT_TURN_NUDGE } from "core/util/turnEnd";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMockStore, getEmptyRootState } from "../../util/test/mockStore";
import type { RootState } from "../store";
import { streamNormalInput } from "./streamNormalInput";

vi.mock("../util/getBaseSystemMessage", () => ({
  getBaseSystemMessage: vi.fn(() => "You are a helpful assistant."),
}));

const grepTool = serializeTool(grepSearchTool);
const SECRET_RESULT = "RESULT-BODY-THE-FILTER-DISLIKED";

const MODEL: ModelDescription = {
  title: "Test Model",
  model: "test-model",
  provider: "anthropic",
  underlyingProviderName: "anthropic",
  completionOptions: { promptCaching: false },
};

/** One scripted reply of the faked model. */
interface Reply {
  text?: string;
  stop: string;
}

const user = (id: string, content: string) => ({
  message: { id, role: "user" as const, content },
  contextItems: [],
});
const callItem = {
  message: {
    id: "a1",
    role: "assistant" as const,
    content: "",
    toolCalls: [
      {
        id: "c1",
        type: "function" as const,
        function: { name: grepTool.function.name, arguments: "{}" },
      },
    ],
  },
  contextItems: [],
  toolCallStates: [
    {
      toolCallId: "c1",
      toolCall: {
        id: "c1",
        type: "function" as const,
        function: { name: grepTool.function.name, arguments: "{}" },
      },
      status: "done" as const,
      parsedArgs: {},
      output: [{ name: "Search", description: "", content: SECRET_RESULT }],
    },
  ],
};
const toolItem = {
  message: {
    id: "t1",
    role: "tool" as const,
    content: SECRET_RESULT,
    toolCallId: "c1",
  },
  contextItems: [],
};

function setup(opts: {
  history: any[];
  replies: Reply[];
  mode?: "agent" | "chat";
  ui?: Record<string, unknown>;
}) {
  const state = getEmptyRootState();
  state.session.id = "s-retry";
  state.session.mode = opts.mode ?? "agent";
  state.session.history = opts.history as RootState["session"]["history"];
  state.config.config = {
    ...state.config.config,
    tools: [grepTool],
    ui: { ...state.config.config.ui, ...opts.ui },
    selectedModelByRole: {
      ...state.config.config.selectedModelByRole,
      chat: MODEL,
    },
  };
  state.ui.toolSettings = {
    [grepTool.function.name]: "allowedWithoutPermission",
  };
  const store = createMockStore(state);
  store.mockIdeMessenger.responseHandlers["llm/compileChat"] = async (
    data: any,
  ) => ({
    compiledChatMessages: data.messages,
    didPrune: false,
    didAge: false,
    contextPercentage: 0.5,
  });
  const queue = [...opts.replies];
  const stream = vi.fn(function () {
    const reply = queue.shift();
    if (!reply) throw new Error("the model was asked more times than scripted");
    return (async function* () {
      if (reply.text) yield [{ role: "assistant", content: reply.text }];
      yield [
        {
          role: "assistant",
          content: "",
          usage: {
            promptTokens: 10,
            completionTokens: reply.text ? 5 : 0,
            response: { stopReason: reply.stop },
          },
        },
      ];
      return {
        prompt: "",
        completion: reply.text ?? "",
        modelTitle: MODEL.title,
        modelProvider: "anthropic",
      } as PromptLog;
    })();
  });
  store.mockIdeMessenger.llmStreamChat = stream as any;
  return {
    store,
    stream,
    run: () => store.dispatch(streamNormalInput({}) as any),
    state: () => store.getState() as RootState,
    /** What request n was sent, as text (the compiled messages). */
    sent: (n: number) =>
      JSON.stringify((stream.mock.calls[n] as any)[0].messages),
  };
}

beforeEach(() => {
  vi.spyOn(console, "debug").mockImplementation(() => {});
});

describe("a filtered, empty reply to a tool result", () => {
  const history = () => [user("u1", "search it"), callItem, toolItem];

  it("is asked again once without that result, which stays in the chat", async () => {
    const t = setup({
      history: history(),
      replies: [
        { stop: "content_filtered" },
        { text: "Here is what I found.", stop: "end_turn" },
      ],
    });
    await t.run();

    expect(t.stream).toHaveBeenCalledTimes(2);
    expect(t.sent(0)).toContain(SECRET_RESULT);
    expect(t.sent(1)).not.toContain(SECRET_RESULT);
    expect(t.sent(1)).toContain("output removed by you");

    const final = t.state().session;
    // Nothing was deleted: the result is still shown and saved
    expect(JSON.stringify(final.history)).toContain(SECRET_RESULT);
    expect(
      final.history.find((h) => h.message.id === "a1")?.removedByUser,
    ).toEqual({ toolResults: ["c1"] });
    // The empty reply is gone and the new one is there; no error is left over
    expect(final.history.at(-1)?.message.content).toBe("Here is what I found.");
    expect(
      final.history.filter(
        (h) => h.message.role === "assistant" && h.message.content === "",
      ).length,
    ).toBe(1); // only the call item
    expect(final.inlineErrorMessage).toBeUndefined();
    expect(final.isStreaming).toBe(false);
  });

  it("is not asked a third time: a second filtered stop ends the turn with the filtered message", async () => {
    const t = setup({
      history: history(),
      replies: [{ stop: "content_filtered" }, { stop: "content_filtered" }],
    });
    await t.run();

    expect(t.stream).toHaveBeenCalledTimes(2);
    const error = t.state().session.inlineErrorMessage as any;
    expect(error.detail).toContain("filtered");
    expect(error.detail).toContain("content_filtered");
    expect(t.state().session.isStreaming).toBe(false);
  });

  it.each(["content_filter", "refusal", "guardrail_intervened"])(
    "also acts on a %s stop",
    async (stop) => {
      const t = setup({
        history: history(),
        replies: [{ stop }, { text: "Done.", stop: "stop" }],
      });
      await t.run();
      expect(t.stream).toHaveBeenCalledTimes(2);
    },
  );

  it("does not act when the reply answers the person's own message", async () => {
    const t = setup({
      history: [user("u1", "hello")],
      replies: [{ stop: "content_filtered" }],
    });
    await t.run();
    expect(t.stream).toHaveBeenCalledTimes(1);
    expect((t.state().session.inlineErrorMessage as any).detail).toContain(
      "filtered",
    );
    expect(t.state().session.history[0].removedByUser).toBeUndefined();
  });

  it("does not act on an ordinary empty stop (that has its own single retry)", async () => {
    const t = setup({
      history: history(),
      replies: [{ stop: "end_turn" }, { text: "ok", stop: "end_turn" }],
    });
    await t.run();
    expect(t.stream).toHaveBeenCalledTimes(2);
    // The result was not withheld: this was the plain empty-reply retry
    expect(t.sent(1)).toContain(SECRET_RESULT);
    expect(
      t.state().session.history.find((h) => h.message.id === "a1")
        ?.removedByUser,
    ).toBeUndefined();
  });
});

describe("a reply that names its next step and stops", () => {
  const ASK = [user("u1", "do the work")];
  const ANNOUNCE = "I'll start with the source call sites.";

  it("is asked once to carry on, and the model's answer to that ends the turn", async () => {
    const t = setup({
      history: ASK,
      replies: [
        { text: ANNOUNCE, stop: "stop" },
        { text: "All done: the tests pass.", stop: "stop" },
      ],
    });
    await t.run();

    expect(t.stream).toHaveBeenCalledTimes(2);
    expect(t.sent(0)).not.toContain(ACT_TURN_NUDGE);
    expect(t.sent(1)).toContain(ACT_TURN_NUDGE);
    const roles = t.state().session.history.map((h) => h.message.role);
    expect(roles).toEqual(["user", "assistant", "user", "assistant"]);
    expect(t.state().session.history.at(-1)?.message.content).toBe(
      "All done: the tests pass.",
    );
    expect(t.state().session.isStreaming).toBe(false);
  });

  it("is asked only once in a row: a second announcement ends the turn", async () => {
    const t = setup({
      history: ASK,
      replies: [
        { text: ANNOUNCE, stop: "stop" },
        { text: "Next, I will read the config.", stop: "stop" },
      ],
    });
    await t.run();
    expect(t.stream).toHaveBeenCalledTimes(2);
    expect(t.state().session.isStreaming).toBe(false);
  });

  it("is left alone when the reply offers or asks something", async () => {
    const t = setup({
      history: ASK,
      replies: [
        {
          text: "The plan is ready.\n\nLet me know if you want me to start.",
          stop: "stop",
        },
      ],
    });
    await t.run();
    expect(t.stream).toHaveBeenCalledTimes(1);
  });

  it("is left alone after a limit or a filter stop", async () => {
    for (const stop of ["length", "max_tokens", "content_filter"]) {
      const t = setup({
        history: ASK,
        replies: [{ text: ANNOUNCE, stop }],
      });
      await t.run();
      expect(t.stream).toHaveBeenCalledTimes(1);
    }
  });

  it("is left alone in Chat mode", async () => {
    const t = setup({
      history: ASK,
      mode: "chat",
      replies: [{ text: ANNOUNCE, stop: "stop" }],
    });
    await t.run();
    expect(t.stream).toHaveBeenCalledTimes(1);
  });

  it("is left alone when the setting is off", async () => {
    const t = setup({
      history: ASK,
      ui: { nudgeAnnouncedSteps: false },
      replies: [{ text: ANNOUNCE, stop: "stop" }],
    });
    await t.run();
    expect(t.stream).toHaveBeenCalledTimes(1);
  });

  it("does not send the nudge when the setting is unset: it is on by default", async () => {
    const t = setup({
      history: ASK,
      replies: [
        { text: ANNOUNCE, stop: "stop" },
        { text: "Finished.", stop: "stop" },
      ],
    });
    await t.run();
    expect(t.stream).toHaveBeenCalledTimes(2);
  });
});
