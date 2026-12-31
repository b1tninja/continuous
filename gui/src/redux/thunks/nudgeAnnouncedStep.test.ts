import type { ChatHistoryItem } from "core";
import { ACT_TURN_NUDGE, TURN_NUDGE_TOTAL } from "core/util/turnEnd";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RootState } from "../store";
import { addUserInputToHistory } from "./addUserInputToHistory";
import {
  actNudgesThisTurn,
  nudgeAnnouncedStep,
  shouldNudgeAnnouncedStep,
} from "./nudgeAnnouncedStep";

vi.mock("./addUserInputToHistory", () => ({
  addUserInputToHistory: vi.fn(async () => ({})),
}));

const ANNOUNCE =
  "I'll start with the source call sites and client implementations.";

const item = (
  role: "user" | "assistant" | "tool",
  content: string,
  extra: object = {},
): ChatHistoryItem =>
  ({ message: { role, content, ...extra }, contextItems: [] }) as never;
const call = (): ChatHistoryItem =>
  item("assistant", "", {
    toolCalls: [{ id: "1", type: "function", function: { name: "Read" } }],
  });
const nudge = () => item("user", ACT_TURN_NUDGE);

const base = {
  mode: "agent",
  loopRunning: false,
  toolCount: 5,
  stopReason: "stop",
};

describe("shouldNudgeAnnouncedStep", () => {
  const stalled = [item("user", "go on"), item("assistant", ANNOUNCE)];

  it("nudges a reply that named the next step and stopped", () => {
    expect(shouldNudgeAnnouncedStep({ ...base, history: stalled })).toBe(true);
  });

  it("nudges after a tool result too", () => {
    expect(
      shouldNudgeAnnouncedStep({
        ...base,
        history: [
          item("user", "go"),
          call(),
          item("tool", "ok", { toolCallId: "1" }),
          item("assistant", ANNOUNCE),
        ],
      }),
    ).toBe(true);
  });

  it.each(["chat", "plan", "background"])("not in %s mode", (mode) => {
    expect(shouldNudgeAnnouncedStep({ ...base, mode, history: stalled })).toBe(
      false,
    );
  });

  it("not in a Loop run, with no tools on offer, or when turned off", () => {
    expect(
      shouldNudgeAnnouncedStep({
        ...base,
        loopRunning: true,
        history: stalled,
      }),
    ).toBe(false);
    expect(
      shouldNudgeAnnouncedStep({ ...base, toolCount: 0, history: stalled }),
    ).toBe(false);
    expect(
      shouldNudgeAnnouncedStep({ ...base, enabled: false, history: stalled }),
    ).toBe(false);
    expect(
      shouldNudgeAnnouncedStep({ ...base, enabled: true, history: stalled }),
    ).toBe(true);
  });

  it.each(["length", "max_tokens", "content_filtered", "refusal"])(
    "not after a %s stop, which a repeat would meet again",
    (stopReason) => {
      expect(
        shouldNudgeAnnouncedStep({ ...base, stopReason, history: stalled }),
      ).toBe(false);
    },
  );

  it("is not held back by an unreported stop reason", () => {
    expect(
      shouldNudgeAnnouncedStep({
        ...base,
        stopReason: undefined,
        history: stalled,
      }),
    ).toBe(true);
  });

  it("leaves alone a reply with a tool call, an empty reply and a finished one", () => {
    const user = item("user", "go");
    expect(shouldNudgeAnnouncedStep({ ...base, history: [user, call()] })).toBe(
      false,
    );
    expect(
      shouldNudgeAnnouncedStep({
        ...base,
        history: [user, item("assistant", "")],
      }),
    ).toBe(false);
    expect(
      shouldNudgeAnnouncedStep({
        ...base,
        history: [user, item("assistant", "Done: the tests pass.")],
      }),
    ).toBe(false);
    expect(shouldNudgeAnnouncedStep({ ...base, history: [] })).toBe(false);
  });

  it("leaves alone a reply that offers or asks", () => {
    expect(
      shouldNudgeAnnouncedStep({
        ...base,
        history: [
          item("user", "go"),
          item(
            "assistant",
            "That is the plan.\n\nLet me know if you want me to start.",
          ),
        ],
      }),
    ).toBe(false);
  });

  it("stops after one nudge in a row", () => {
    expect(
      shouldNudgeAnnouncedStep({
        ...base,
        history: [...stalled, nudge(), item("assistant", ANNOUNCE)],
      }),
    ).toBe(false);
  });

  it("allows another once a nudge led to a tool call, up to the turn total", () => {
    const round = [nudge(), call(), item("tool", "ok", { toolCallId: "1" })];
    const history = [...stalled];
    for (let i = 0; i < TURN_NUDGE_TOTAL - 1; i++) {
      history.push(...round, item("assistant", ANNOUNCE));
      expect(shouldNudgeAnnouncedStep({ ...base, history })).toBe(true);
    }
    history.push(...round, item("assistant", ANNOUNCE));
    expect(actNudgesThisTurn(history).total).toBe(TURN_NUDGE_TOTAL);
    expect(shouldNudgeAnnouncedStep({ ...base, history })).toBe(false);
  });
});

describe("actNudgesThisTurn", () => {
  it("counts back to the person's own message and no further", () => {
    const history = [
      item("user", "first"),
      item("assistant", ANNOUNCE),
      nudge(),
      item("assistant", ANNOUNCE),
      item("user", "second"),
      item("assistant", ANNOUNCE),
    ];
    expect(actNudgesThisTurn(history)).toEqual({ sinceToolUse: 0, total: 0 });
    expect(actNudgesThisTurn(history.slice(0, 4))).toEqual({
      sinceToolUse: 1,
      total: 1,
    });
  });

  it("restarts the run of nudges at a tool result", () => {
    const history = [
      item("user", "go"),
      nudge(),
      call(),
      item("tool", "ok", { toolCallId: "1" }),
      item("assistant", ANNOUNCE),
    ];
    expect(actNudgesThisTurn(history)).toEqual({ sinceToolUse: 0, total: 1 });
  });
});

describe("nudgeAnnouncedStep", () => {
  beforeEach(() => vi.mocked(addUserInputToHistory).mockClear());

  const run = (history: ChatHistoryItem[], ui?: object, mode = "agent") =>
    nudgeAnnouncedStep({
      state: {
        session: { history, loop: undefined, mode },
        config: { config: { ui } },
      } as unknown as RootState,
      toolCount: 3,
      stopReason: "stop",
      dispatch: vi.fn() as never,
      getState: (() => ({ session: { history } })) as never,
      ideMessenger: {} as never,
    });

  it("adds the nudge as the person's next message and says so", async () => {
    const history = [item("user", "go"), item("assistant", ANNOUNCE)];
    expect(await run(history)).toBe(true);
    const sent = vi.mocked(addUserInputToHistory).mock.calls[0][0];
    expect(JSON.stringify(sent.editorState)).toContain(ACT_TURN_NUDGE);
    expect(sent.index).toBe(2);
    expect(sent.modifiers).toEqual({ noContext: true, useCodebase: false });
  });

  it("sends nothing when the setting is off, or in Chat mode", async () => {
    const history = [item("user", "go"), item("assistant", ANNOUNCE)];
    expect(await run(history, { nudgeAnnouncedSteps: false })).toBe(false);
    expect(await run(history, undefined, "chat")).toBe(false);
    expect(addUserInputToHistory).not.toHaveBeenCalled();
  });
});
