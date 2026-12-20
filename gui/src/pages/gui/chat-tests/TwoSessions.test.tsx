import type { JSONContent } from "@tiptap/core";
import type { InputModifiers, Session } from "core";
import { act, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MockIdeMessenger } from "../../../context/MockIdeMessenger";
import { selectRuntime, withSession } from "../../../redux/sessions/scope";
import { switchSession } from "../../../redux/sessions/runtimesSlice";
import { newSession } from "../../../redux/slices/sessionSlice";
import { streamResponseThunk } from "../../../redux/thunks/streamResponse";
import { setConfigResult } from "../../../redux/slices/configSlice";
import { copyOf } from "core/util";
import { setupStore } from "../../../redux/store";
import { releaseInOrder, scriptTurns } from "../../../util/test/sessions";

vi.mock("../../../redux/util/getBaseSystemMessage", () => ({
  getBaseSystemMessage: vi.fn(() => "You are a helpful assistant."),
}));

vi.mock(
  "../../../components/mainInput/TipTapEditor/utils/resolveEditorContent",
  () => ({ resolveEditorContent: vi.fn() }),
);
import { resolveEditorContent } from "../../../components/mainInput/TipTapEditor/utils/resolveEditorContent";

/*
 * Two sessions stream at once (plans/design/session-runtime.md, 6.1), at
 * store level: the person leaves a streaming session for a new one, sends
 * there, and both finish in their own runtime. `switchSession` parks;
 * `newSession` (what every user switch is until pull request 7) stops.
 */

const modifiers: InputModifiers = { useCodebase: false, noContext: true };

function editorStateOf(text: string): JSONContent {
  return {
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text }] }],
  };
}

function setup() {
  const ideMessenger = new MockIdeMessenger();
  const store = setupStore({ ideMessenger });
  const config = copyOf(store.getState().config.config);
  const mock = {
    model: "mock",
    provider: "mock",
    title: "Mock LLM",
    underlyingProviderName: "mock",
  };
  config.modelsByRole.chat.push(mock);
  config.selectedModelByRole.chat = mock;
  store.dispatch(
    setConfigResult({ config, configLoadInterrupted: false, errors: [] }),
  );
  ideMessenger.responseHandlers["llm/compileChat"] = async (data) => ({
    compiledChatMessages: data.messages,
    didPrune: false,
    contextPercentage: 0.1,
  });
  const saves: { id: string; text: string }[] = [];
  const record = async (session: Session) => {
    saves.push({
      id: session.sessionId,
      text: JSON.stringify(session.history),
    });
    return undefined;
  };
  ideMessenger.responseHandlers["history/save"] = record;
  ideMessenger.responseHandlers["history/saveDelta"] = async (data: any) => {
    saves.push({
      id: data.sessionId,
      text: JSON.stringify(data),
    });
    return { rev: null };
  };
  ideMessenger.responses["context/getSymbolsForFiles"] = {};
  vi.mocked(resolveEditorContent).mockImplementation(async (args: any) => {
    const text = args.editorState.content[0].content[0].text as string;
    return {
      selectedContextItems: [],
      selectedCode: [],
      content: text,
      legacyCommandWithInput: undefined,
    };
  });
  return { store, ideMessenger, saves };
}

function send(
  store: ReturnType<typeof setupStore>,
  sessionId: string,
  text: string,
) {
  // Not awaited: the thunk lasts as long as its stream
  void store.dispatch(
    withSession(
      sessionId,
      streamResponseThunk({
        editorState: editorStateOf(text),
        modifiers,
      }) as never,
    ) as never,
  );
}

const textOf = (history: { message: { content: unknown } }[]) =>
  JSON.stringify(history);

async function twoSessions(leave: "switchSession" | "newSession") {
  const { store, ideMessenger, saves } = setup();
  const [alpha, beta] = scriptTurns(ideMessenger, [
    { prompt: "alpha", reply: "reply-alpha" },
    { prompt: "beta", reply: "reply-beta" },
  ]);
  const A = store.getState().session.id;

  send(store, A, "alpha");
  await waitFor(() => expect(alpha.started()).toBe(true));
  expect(store.getState().session.isStreaming).toBe(true);

  await act(async () => {
    if (leave === "switchSession") {
      store.dispatch(switchSession({}));
    } else {
      store.dispatch(newSession());
    }
  });
  const B = store.getState().session.id;
  expect(B).not.toBe(A);

  send(store, B, "beta");
  await waitFor(() => expect(beta.started()).toBe(true));
  return { store, ideMessenger, saves, alpha, beta, A, B };
}

describe("two sessions stream at once", () => {
  beforeEach(() => {
    vi.mocked(resolveEditorContent).mockReset();
  });

  it("switchSession parks A, and both finish in their own runtime", async () => {
    const { store, saves, alpha, beta, A, B } =
      await twoSessions("switchSession");
    expect(store.getState().runtimes.parked[A]).toBeDefined();
    expect(selectRuntime(store.getState(), A)?.isStreaming).toBe(true);

    await act(async () => {
      await releaseInOrder(
        [beta, alpha],
        () => new Promise((r) => setTimeout(r, 20)),
      );
    });
    await waitFor(() => {
      expect(selectRuntime(store.getState(), A)?.isStreaming).toBe(false);
      expect(selectRuntime(store.getState(), B)?.isStreaming).toBe(false);
    });

    const a = selectRuntime(store.getState(), A)!;
    const b = selectRuntime(store.getState(), B)!;
    expect(a.history.at(-1)?.message.content).toBe("reply-alpha");
    expect(b.history.at(-1)?.message.content).toBe("reply-beta");
    expect(textOf(a.history)).not.toContain("beta");
    expect(textOf(b.history)).not.toContain("alpha");
    expect(alpha.aborted()).toBe(false);
    expect(beta.aborted()).toBe(false);

    // Every save names one session and holds only that session's text
    expect(saves.length).toBeGreaterThan(0);
    for (const save of saves) {
      if (save.id === A) expect(save.text).not.toContain("beta");
      else if (save.id === B) expect(save.text).not.toContain("alpha");
    }
    expect(saves.some((s) => s.id === A)).toBe(true);
    expect(saves.some((s) => s.id === B)).toBe(true);
    expect(store.getState().session.id).toBe(B);
  });

  it("before: newSession stops A, which is today's behaviour", async () => {
    const { store, alpha, A } = await twoSessions("newSession");
    // A's stream was aborted in place and its runtime is gone
    expect(alpha.aborted()).toBe(true);
    expect(selectRuntime(store.getState(), A)).toBeUndefined();
  });
});
