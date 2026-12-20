import { describe, expect, it } from "vitest";
import { MockIdeMessenger } from "../context/MockIdeMessenger";
import { newSession } from "./slices/sessionSlice";
import { setupStore } from "./store";

async function settle() {
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
}

describe("sessionOpenMiddleware at start", () => {
  it("tells core which sessions this webview holds open, before it opens any", async () => {
    const messenger = new MockIdeMessenger();
    const calls: { type: string; data: any }[] = [];
    const request = messenger.request.bind(messenger);
    messenger.request = (async (type: any, data: any) => {
      calls.push({ type, data });
      return request(type, data);
    }) as typeof messenger.request;
    const store = setupStore({ ideMessenger: messenger });
    await settle();
    // A reloaded webview starts with nothing open: core drops what the old one left
    expect(calls[0]).toEqual({
      type: "history/closeOthers",
      data: { keep: [] },
    });

    store.dispatch(
      newSession({
        sessionId: "shown",
        title: "Shown",
        workspaceDirectory: "",
        history: [
          {
            message: { id: "m", role: "user", content: "hi" },
            contextItems: [],
          },
        ],
      } as any),
    );
    await settle();
    const types = calls.map((c) => `${c.type}:${c.data?.id ?? ""}`);
    expect(types.indexOf("history/open:shown")).toBeGreaterThan(0);
  });
});
