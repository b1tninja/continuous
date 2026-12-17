import { describe, expect, it, vi } from "vitest";

import {
  createNativeElicitationAsker,
  wantsNativeQuestions,
  type NativeElicitRequest,
} from "./mcpElicitationNative";

const field = {
  name: "x",
  title: "X",
  required: true,
  kind: "string" as const,
};

function asker(
  request: (r: NativeElicitRequest) => Promise<unknown>,
  extra: { answerTimeoutMs?: number } = {},
) {
  const cancel = vi.fn();
  return {
    cancel,
    asker: createNativeElicitationAsker({
      request,
      cancel,
      newId: () => "id1",
      ...extra,
    }),
  };
}

const q = { server: "docs", message: "m", fields: [field] };
const u = { server: "docs", message: "m", url: "https://example.com/x" };

describe("the native asker", () => {
  it("sends a form and returns an accepted answer", async () => {
    const seen: NativeElicitRequest[] = [];
    const { asker: a } = asker(async (r) => {
      seen.push(r);
      return { action: "accept", content: { x: "v" } };
    });
    expect(await a.ask(q)).toEqual({ action: "accept", content: { x: "v" } });
    expect(seen[0]).toMatchObject({
      kind: "form",
      requestId: "id1",
      server: "docs",
    });
  });

  it("an accept of a form with no answers is a cancel, never an accept of nothing", async () => {
    for (const bad of [
      { action: "accept" },
      { action: "accept", content: [] },
      { action: "accept", content: "x" },
      null,
      "accept",
      { action: "other" },
    ]) {
      const { asker: a } = asker(async () => bad);
      expect(await a.ask(q), JSON.stringify(bad)).toEqual({ action: "cancel" });
    }
  });

  it("passes decline and cancel through", async () => {
    expect(
      await asker(async () => ({ action: "decline" })).asker.ask(q),
    ).toEqual({ action: "decline" });
    expect(
      await asker(async () => ({ action: "cancel" })).asker.ask(q),
    ).toEqual({ action: "cancel" });
  });

  it("sends a url and an accept carries no content", async () => {
    const seen: NativeElicitRequest[] = [];
    const { asker: a } = asker(async (r) => {
      seen.push(r);
      return { action: "accept", content: { sneaky: 1 } };
    });
    expect(await a.askUrl!(u)).toEqual({ action: "accept" });
    expect(seen[0]).toMatchObject({
      kind: "url",
      url: "https://example.com/x",
    });
  });

  it("closes the prompts and cancels when the server gives up", async () => {
    const ctl = new AbortController();
    const { asker: a, cancel } = asker(() => new Promise(() => {}));
    const pending = a.ask({ ...q, signal: ctl.signal });
    ctl.abort();
    expect(await pending).toEqual({ action: "cancel" });
    expect(cancel).toHaveBeenCalledWith("id1");
  });

  it("does not ask when it is already aborted", async () => {
    const request = vi.fn();
    const ctl = new AbortController();
    ctl.abort();
    const { asker: a } = asker(request);
    expect(await a.ask({ ...q, signal: ctl.signal })).toEqual({
      action: "cancel",
    });
    expect(request).not.toHaveBeenCalled();
  });

  it("cancels, closes and says so when nobody answers in time", async () => {
    vi.useFakeTimers();
    try {
      const unasked = vi.fn();
      const { asker: a, cancel } = asker(() => new Promise(() => {}), {
        answerTimeoutMs: 60_000,
      });
      const pending = a.ask({ ...q, unasked });
      await vi.advanceTimersByTimeAsync(60_001);
      expect(await pending).toEqual({ action: "cancel" });
      expect(cancel).toHaveBeenCalledWith("id1");
      expect(unasked).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects, and closes the prompts, when the host cannot be reached", async () => {
    const { asker: a, cancel } = asker(async () => {
      throw new Error("no host");
    });
    await expect(a.ask(q)).rejects.toThrow("no host");
    expect(cancel).toHaveBeenCalledWith("id1");
  });

  it("ignores an answer that arrives after it was cancelled", async () => {
    const ctl = new AbortController();
    let late!: (v: unknown) => void;
    const { asker: a } = asker(() => new Promise((r) => (late = r)));
    const pending = a.ask({ ...q, signal: ctl.signal });
    ctl.abort();
    late({ action: "accept", content: { x: "too late" } });
    expect(await pending).toEqual({ action: "cancel" });
  });
});

describe("wantsNativeQuestions", () => {
  it("is on in VS Code", () => {
    expect(wantsNativeQuestions("vscode", {})).toBe(true);
    expect(
      wantsNativeQuestions("vscode", { CONTINUOUS_MCP_QUESTIONS: "dialog" }),
    ).toBe(true);
  });

  it("is off in other editors", () => {
    expect(wantsNativeQuestions("jetbrains", {})).toBe(false);
    expect(wantsNativeQuestions("", {})).toBe(false);
  });

  it("keeps the chat form when asked to, in any case and with spaces", () => {
    for (const v of ["chat", "CHAT", " chat "]) {
      expect(
        wantsNativeQuestions("vscode", { CONTINUOUS_MCP_QUESTIONS: v }),
      ).toBe(false);
    }
  });
});
