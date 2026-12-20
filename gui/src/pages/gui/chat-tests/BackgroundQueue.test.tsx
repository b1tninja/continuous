import type { JSONContent } from "@tiptap/core";
import type { InputModifiers } from "core";
import { copyOf } from "core/util";
import { act, render, waitFor as waitForWithin } from "@testing-library/react";
import { Provider } from "react-redux";
import { IdeMessengerProvider } from "../../../context/IdeMessenger";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  MockIdeMessenger,
  lastUserMessageIncludes,
} from "../../../context/MockIdeMessenger";
import { RuntimeDrivers } from "../../../hooks/useRuntimeDrivers";
import { selectRuntime } from "../../../redux/sessions/scope";
import { switchSession } from "../../../redux/sessions/runtimesSlice";
import { setConfigResult } from "../../../redux/slices/configSlice";
import { sendSessionInput } from "../../../redux/thunks/sendSessionInput";
import { setupStore } from "../../../redux/store";
import { scriptTurns } from "../../../util/test/sessions";

vi.mock("../../../redux/util/getBaseSystemMessage", () => ({
  getBaseSystemMessage: vi.fn(() => "You are a helpful assistant."),
}));

vi.mock(
  "../../../components/mainInput/TipTapEditor/utils/resolveEditorContent",
  () => ({ resolveEditorContent: vi.fn() }),
);
import { resolveEditorContent } from "../../../components/mainInput/TipTapEditor/utils/resolveEditorContent";

/*
 * The queue is sent by a driver that runs for every live session
 * (plans/design/session-runtime.md, 1.5 and pull request 4), not by the
 * screen that shows one. A message typed while a session's agent worked is
 * sent when that turn ends, whether or not the session is on screen.
 */

// A busy machine needs more than the default second for a stream to run
const waitFor = (check: () => void) =>
  waitForWithin(check, { timeout: 15_000 });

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
  const configure = () => {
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
  };
  ideMessenger.responseHandlers["llm/compileChat"] = async (data) => ({
    compiledChatMessages: data.messages,
    didPrune: false,
    contextPercentage: 0.1,
  });
  ideMessenger.responseHandlers["history/save"] = async () => undefined;
  ideMessenger.responseHandlers["history/saveDelta"] = async () => ({
    rev: null,
  });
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
  return { store, ideMessenger, configure };
}

const send = (
  store: ReturnType<typeof setupStore>,
  sessionId: string,
  text: string,
) =>
  store.dispatch(
    sendSessionInput(sessionId, {
      editorState: editorStateOf(text),
      modifiers,
    }) as never,
  ) as unknown as string;

const textOf = (history: unknown) => JSON.stringify(history);

/** A, working on "alpha", with "later" queued behind it; then B takes the screen. */
async function parkWorkingSessionWithQueue(withDrivers: boolean) {
  const { store, ideMessenger, configure } = setup();
  const [alpha, later] = scriptTurns(ideMessenger, [
    { prompt: "alpha", reply: "reply-alpha" },
    { prompt: "later", reply: "reply-later" },
  ]);
  if (withDrivers) {
    // Only the drivers: no screen, no listeners
    await act(async () => {
      render(
        <IdeMessengerProvider messenger={ideMessenger}>
          <Provider store={store}>
            <RuntimeDrivers />
          </Provider>
        </IdeMessengerProvider>,
      );
    });
  }
  configure();
  const A = store.getState().session.id;

  expect(send(store, A, "alpha")).toBe("sent");
  await waitFor(() => expect(alpha.started()).toBe(true));
  // Typed while the agent works: it waits for the turn end
  expect(send(store, A, "later")).toBe("queued");
  expect(store.getState().session.queuedMessages).toHaveLength(1);

  await act(async () => {
    store.dispatch(switchSession({}));
  });
  const B = store.getState().session.id;
  expect(B).not.toBe(A);
  expect(selectRuntime(store.getState(), A)?.queuedMessages).toHaveLength(1);
  return { store, alpha, later, A, B };
}

vi.setConfig({ testTimeout: 30_000 });

describe("a message queued in a session that is not on screen", () => {
  beforeEach(() => {
    vi.mocked(resolveEditorContent).mockReset();
  });

  it("is sent at the end of that session's turn, and only into it", async () => {
    const { store, alpha, later, A, B } =
      await parkWorkingSessionWithQueue(true);

    await act(async () => {
      alpha.release();
    });

    // The driver of A took the queue and started the turn
    await waitFor(() => expect(later.started()).toBe(true));
    await act(async () => {
      later.release();
    });
    await waitFor(() => {
      const a = selectRuntime(store.getState(), A)!;
      expect(a.isStreaming).toBe(false);
      expect(a.history.at(-1)?.message.content).toBe("reply-later");
    });
    const a = selectRuntime(store.getState(), A)!;
    expect(a.queuedMessages).toHaveLength(0);
    expect(a.isQueueSendRequested).toBe(false);
    expect(textOf(a.history)).toContain("reply-alpha");

    // The session on screen never heard of it
    expect(store.getState().session.id).toBe(B);
    expect(store.getState().session.history).toHaveLength(0);
    expect(store.getState().session.queuedMessages).toHaveLength(0);
  });

  it("waits, with nothing mounted to drive it", async () => {
    // The control: the same steps with no driver. This is today's behaviour
    // for a session that is not on screen: its queue sits until someone
    // looks at it.
    const { store, alpha, later, A } = await parkWorkingSessionWithQueue(false);

    await act(async () => {
      alpha.release();
    });
    await waitFor(() =>
      expect(selectRuntime(store.getState(), A)?.isStreaming).toBe(false),
    );
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(later.started()).toBe(false);
    expect(selectRuntime(store.getState(), A)?.queuedMessages).toHaveLength(1);
    expect(selectRuntime(store.getState(), A)?.isQueueSendRequested).toBe(true);
  });

  it("partial output of a parked session goes to its own history, and the shown one's does not change", async () => {
    const { store, ideMessenger, configure } = setup();
    configure();
    // Two chunks, held before each: the test lets one through at a time
    const alpha = ideMessenger.scriptStream(lastUserMessageIncludes("alpha"), [
      { role: "assistant", content: "part-one " },
      { role: "assistant", content: "part-two" },
    ]);
    const A = store.getState().session.id;
    expect(send(store, A, "alpha")).toBe("sent");
    await waitFor(() => expect(alpha.started()).toBe(true));
    await act(async () => {
      store.dispatch(switchSession({}));
    });
    const B = store.getState().session.id;
    expect(B).not.toBe(A);
    const shownBefore = store.getState().session;

    // The first chunk reached the parked session's own history while it was
    // parked (or just before): the shown session's did not change
    await waitFor(() =>
      expect(textOf(selectRuntime(store.getState(), A)?.history)).toContain(
        "part-one",
      ),
    );
    expect(selectRuntime(store.getState(), A)?.isStreaming).toBe(true);
    expect(textOf(selectRuntime(store.getState(), A)?.history)).not.toContain(
      "part-two",
    );
    expect(store.getState().session.history).toBe(shownBefore.history);

    // The second chunk comes after the switch, so it can only have been
    // routed
    await act(async () => {
      alpha.releaseOne();
    });
    await waitFor(() =>
      expect(textOf(selectRuntime(store.getState(), A)?.history)).toContain(
        "part-two",
      ),
    );
    expect(selectRuntime(store.getState(), A)?.isStreaming).toBe(true);
    expect(store.getState().session.history).toBe(shownBefore.history);
    expect(store.getState().session.isStreaming).toBe(false);

    await act(async () => {
      alpha.release();
    });
    await waitFor(() =>
      expect(selectRuntime(store.getState(), A)?.isStreaming).toBe(false),
    );
    const a = selectRuntime(store.getState(), A)!;
    expect(a.history.at(-1)?.message.content).toBe("part-one part-two");
    expect(store.getState().session.id).toBe(B);
    expect(store.getState().session.history).toHaveLength(0);
  });
});
