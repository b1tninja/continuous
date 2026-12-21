import type { Session } from "core";
import { describe, expect, it } from "vitest";
import { MockIdeMessenger } from "../../context/MockIdeMessenger";
import { switchSession } from "../sessions/runtimesSlice";
import { selectRuntime, withSession } from "../sessions/scope";
import { enqueueMessage, newSession } from "../slices/sessionSlice";
import { setupStore } from "../store";
import { sendQueuedSessionMessages } from "./sendSessionInput";

/*
 * A queued send that finds no chat model (none is selected in this store).
 */

const loaded = (id: string): Session => ({
  sessionId: id,
  title: id,
  workspaceDirectory: "",
  history: [
    { message: { role: "user", content: "hi" }, contextItems: [] },
    { message: { role: "assistant", content: "hello" }, contextItems: [] },
  ],
});

const queued = (text: string) =>
  enqueueMessage({
    editorState: {
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text }] }],
    },
    modifiers: { useCodebase: false, noContext: true },
  });

function setup() {
  const store = setupStore({ ideMessenger: new MockIdeMessenger() });
  store.dispatch(newSession(loaded("A")));
  store.dispatch(withSession("A", (d) => d(queued("later"))) as never);
  return store;
}

describe("a queued send with no model", () => {
  it("in a session that is not on screen, keeps the message queued: nobody is there to see it go", () => {
    const store = setup();
    store.dispatch(switchSession({ load: loaded("B") }));
    expect(store.getState().session.id).toBe("B");

    const outcome = store.dispatch(sendQueuedSessionMessages("A"));

    expect(outcome).toBe("no-model");
    const a = selectRuntime(store.getState(), "A")!;
    expect(a.queuedMessages).toHaveLength(1);
    expect(a.history).toHaveLength(2);
  });

  it("in the session on screen, takes the queue as before (the screen says no model is selected)", () => {
    const store = setup();
    const outcome = store.dispatch(sendQueuedSessionMessages("A"));
    expect(outcome).toBe("no-model");
    expect(store.getState().session.queuedMessages).toHaveLength(0);
  });
});
