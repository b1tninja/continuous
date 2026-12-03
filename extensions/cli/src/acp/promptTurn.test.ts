import { describe, expect, it } from "vitest";

import type { StopHookLoop } from "../hooks/lifecycleHooks.js";

import { runAcpPromptTurn, type AcpPromptTurn } from "./promptTurn.js";

function setup(over: Partial<AcpPromptTurn> = {}) {
  const log: string[] = [];
  const turn: AcpPromptTurn = {
    text: "hello",
    submitHooks: async (t) => {
      log.push(`submit:${t}`);
      return { prompt: t };
    },
    withStopHooks: async (loop: StopHookLoop) => {
      log.push("stop-wrapper");
      return loop.runTurn();
    },
    addUserMessage: (t) => {
      log.push(`user:${t}`);
    },
    streamTurn: async () => {
      log.push("stream");
      return "answer";
    },
    say: (t) => {
      log.push(`say:${t}`);
    },
    describeBlocked: (r) => `blocked(${r})`,
    cancelled: () => false,
    ...over,
  };
  return { turn, log };
}

describe("runAcpPromptTurn", () => {
  it("runs UserPromptSubmit, then the turn inside the Stop hooks", async () => {
    const { turn, log } = setup();
    await runAcpPromptTurn(turn);
    expect(log).toEqual([
      "submit:hello",
      "user:hello",
      "stop-wrapper",
      "stream",
    ]);
  });

  it("sends the prompt with the context a hook added", async () => {
    const { turn, log } = setup({
      submitHooks: async (t) => ({ prompt: `${t}\n\n[Hook context]\nx` }),
    });
    await runAcpPromptTurn(turn);
    expect(log).toContain("user:hello\n\n[Hook context]\nx");
  });

  it("does not send a prompt a hook stopped and says why", async () => {
    const { turn, log } = setup({
      submitHooks: async () => ({ prompt: "hello", blockedReason: "no" }),
    });
    await runAcpPromptTurn(turn);
    expect(log).toEqual(["say:blocked(no)"]);
  });

  it("gives the Stop hook loop the notice and the cancel check", async () => {
    let seen: StopHookLoop | undefined;
    const { turn, log } = setup({
      withStopHooks: async (loop) => {
        seen = loop;
        return undefined;
      },
      cancelled: () => true,
    });
    await runAcpPromptTurn(turn);
    expect(seen?.cancelled?.()).toBe(true);
    seen?.notice("cap");
    expect(log).toContain("say:cap");
  });
});
