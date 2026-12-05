import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resolveElicitation } from "./mcpElicitation";
import {
  ACK_TIMEOUT_MS,
  ANSWER_TIMEOUT_MS,
  createIdeElicitationAsker,
  type McpElicitRequest,
} from "./mcpElicitationIde";
import type { ElicitField } from "./mcpElicitationForm";

const FIELDS: ElicitField[] = [
  { name: "team", title: "Team", required: true, kind: "string" },
];

function setup(
  options: { ackTimeoutMs?: number; answerTimeoutMs?: number } = {},
) {
  const shown: McpElicitRequest[] = [];
  const withdrawn: string[] = [];
  let n = 0;
  const asker = createIdeElicitationAsker({
    sendElicit: (r) => shown.push(r),
    sendWithdraw: (id) => withdrawn.push(id),
    newId: () => `req-${++n}`,
    ...options,
  });
  const question = (signal?: AbortSignal) => ({
    server: "docs",
    message: "Which team?",
    fields: FIELDS,
    signal,
  });
  return { asker, shown, withdrawn, question };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("the IDE elicitation asker", () => {
  it("sends the server, message and fields and resolves with the answer", async () => {
    const { asker, shown, question } = setup();
    const result = asker.ask(question());
    expect(shown).toEqual([
      {
        requestId: "req-1",
        server: "docs",
        message: "Which team?",
        fields: FIELDS,
      },
    ]);
    asker.acknowledge("req-1");
    expect(
      asker.answer("req-1", { action: "accept", content: { team: "core" } }),
    ).toBe(true);
    expect(await result).toEqual({
      action: "accept",
      content: { team: "core" },
    });
    expect(asker.pending()).toBe(0);
  });

  it("passes decline and cancel through, and ignores an answer to nothing", async () => {
    const { asker, question } = setup();
    const a = asker.ask(question());
    asker.answer("req-1", { action: "decline" });
    expect(await a).toEqual({ action: "decline" });
    const b = asker.ask(question());
    asker.answer("req-2", { action: "cancel" });
    expect(await b).toEqual({ action: "cancel" });
    expect(asker.answer("req-2", { action: "decline" })).toBe(false);
    expect(asker.answer("nope", { action: "decline" })).toBe(false);
  });

  it("reads a malformed answer as a dismissal, never as an accept", async () => {
    const { asker, question } = setup();
    const a = asker.ask(question());
    asker.answer("req-1", { action: "accept", content: "x" });
    expect(await a).toEqual({ action: "cancel" });
    const b = asker.ask(question());
    asker.answer("req-2", undefined);
    expect(await b).toEqual({ action: "cancel" });
  });

  it("withdraws the form and cancels when the server aborts the request", async () => {
    const { asker, withdrawn, question } = setup();
    const controller = new AbortController();
    const result = asker.ask(question(controller.signal));
    asker.acknowledge("req-1");
    controller.abort();
    expect(await result).toEqual({ action: "cancel" });
    expect(withdrawn).toEqual(["req-1"]);
    expect(asker.pending()).toBe(0);
    // a late answer finds nothing
    expect(
      asker.answer("req-1", { action: "accept", content: { team: "x" } }),
    ).toBe(false);
  });

  it("does not show a form for a request that was aborted already", async () => {
    const { asker, shown, question } = setup();
    const controller = new AbortController();
    controller.abort();
    expect(await asker.ask(question(controller.signal))).toEqual({
      action: "cancel",
    });
    expect(shown).toHaveLength(0);
  });

  it("cancels when no webview shows the form (no ack)", async () => {
    const { asker, withdrawn, question } = setup();
    const result = asker.ask(question());
    await vi.advanceTimersByTimeAsync(ACK_TIMEOUT_MS);
    expect(await result).toEqual({ action: "cancel" });
    expect(withdrawn).toEqual(["req-1"]);
  });

  it("waits past the ack timeout once the form is acknowledged", async () => {
    const { asker, withdrawn, question } = setup();
    let settled = false;
    const result = asker.ask(question()).then((r) => ((settled = true), r));
    asker.acknowledge("req-1");
    await vi.advanceTimersByTimeAsync(ACK_TIMEOUT_MS * 3);
    expect(settled).toBe(false);
    expect(withdrawn).toEqual([]);
    asker.answer("req-1", { action: "decline" });
    expect(await result).toEqual({ action: "decline" });
  });

  it("cancels a form nobody answers, and withdraws it", async () => {
    const { asker, withdrawn, question } = setup();
    const result = asker.ask(question());
    asker.acknowledge("req-1");
    await vi.advanceTimersByTimeAsync(ANSWER_TIMEOUT_MS);
    expect(await result).toEqual({ action: "cancel" });
    expect(withdrawn).toEqual(["req-1"]);
  });

  it("cancels when the form cannot be sent at all", async () => {
    const asker = createIdeElicitationAsker({
      sendElicit: () => {
        throw new Error("no messenger");
      },
      sendWithdraw: () => {},
    });
    expect(
      await asker.ask({ server: "s", message: "", fields: FIELDS }),
    ).toEqual({
      action: "cancel",
    });
    expect(asker.pending()).toBe(0);
  });

  it("keeps concurrent forms apart", async () => {
    const { asker, shown, withdrawn, question } = setup();
    const first = asker.ask(question());
    const controller = new AbortController();
    const second = asker.ask(question(controller.signal));
    const third = asker.ask(question());
    expect(shown.map((s) => s.requestId)).toEqual(["req-1", "req-2", "req-3"]);
    expect(asker.pending()).toBe(3);
    asker.answer("req-3", { action: "accept", content: { team: "c" } });
    controller.abort();
    asker.answer("req-1", { action: "decline" });
    expect(await third).toEqual({ action: "accept", content: { team: "c" } });
    expect(await second).toEqual({ action: "cancel" });
    expect(await first).toEqual({ action: "decline" });
    expect(withdrawn).toEqual(["req-2"]);
  });
});

describe("the IDE asker behind resolveElicitation", () => {
  const params = {
    mode: "form",
    message: "Which team?",
    requestedSchema: {
      type: "object",
      properties: { team: { type: "string", default: "core" } },
      required: ["team"],
    },
  };
  const resolve = (asker: ReturnType<typeof setup>["asker"], level: any) =>
    resolveElicitation({
      server: "docs",
      params,
      level: () => level,
      asker,
      record: () => {},
    });

  it("shows the form at a manual level and checks the answer against the schema", async () => {
    const { asker, shown } = setup();
    const result = resolve(asker, "manual");
    await vi.advanceTimersByTimeAsync(0);
    expect(shown).toHaveLength(1);
    asker.answer("req-1", { action: "accept", content: { team: 5 } });
    expect(await result).toEqual({ action: "decline" });
  });

  it("at Delegate nothing is shown: the server's defaults answer", async () => {
    const { asker, shown } = setup();
    expect(await resolve(asker, "delegate")).toEqual({
      action: "accept",
      content: { team: "core" },
    });
    expect(shown).toHaveLength(0);
  });

  it("never fills in a secret at Delegate, and shows nothing", async () => {
    const { asker, shown } = setup();
    const out = await resolveElicitation({
      server: "docs",
      params: {
        mode: "form",
        message: "Sign in",
        requestedSchema: {
          type: "object",
          properties: { apiToken: { type: "string", default: "abc" } },
        },
      },
      level: () => "delegate",
      asker,
      record: () => {},
    });
    expect(out).toEqual({ action: "decline" });
    expect(shown).toHaveLength(0);
  });

  it("cancels through to the server when its signal aborts", async () => {
    const { asker, withdrawn } = setup();
    const controller = new AbortController();
    const result = resolveElicitation({
      server: "docs",
      params,
      level: () => "manual",
      asker,
      record: () => {},
      signal: controller.signal,
    });
    await vi.advanceTimersByTimeAsync(0);
    controller.abort();
    expect(await result).toEqual({ action: "cancel" });
    expect(withdrawn).toEqual(["req-1"]);
  });
});
