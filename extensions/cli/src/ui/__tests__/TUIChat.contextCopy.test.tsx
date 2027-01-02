import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetCapturedRequest } from "../../contextView/lastRequest.js";
import { services } from "../../services/index.js";

import {
  chunk,
  ENTER,
  registerFlowServices,
  renderFlow,
  resetFlowState,
  ScriptedLlm,
  testModel,
  toolTurn,
  type,
  waitUntil,
} from "./TUIChat.flowHarness.js";

const copied = vi.hoisted(() => [] as string[]);
vi.mock("../../util/clipboardWrite.js", () => ({
  copyToClipboard: async (text: string) => {
    copied.push(text);
    return { method: "helper", helper: "stand-in" };
  },
  writeCopyTempFile: () => "/nowhere",
}));

const withUsage = (chunks: any[], prompt: number) => [
  ...chunks,
  {
    ...chunk({}),
    choices: [],
    usage: { prompt_tokens: prompt, completion_tokens: 10 },
  },
];

const notices = () =>
  services.chatHistory
    .getHistory()
    .filter((i) => i.message.role === "system")
    .map((i) => String(i.message.content));

describe("TUIChat - /context and /copy", () => {
  beforeEach(async () => {
    await resetFlowState();
    resetCapturedRequest();
    copied.length = 0;
    vi.spyOn(services.model, "getState").mockReturnValue({
      model: testModel,
    } as any);
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await resetFlowState();
  });

  it("shows the context and copies the last reply without a model request", async () => {
    const llm = new ScriptedLlm([
      withUsage(toolTurn("Read", { filepath: "package.json" }), 3000),
      withUsage(
        [chunk({ content: "All **done** here." }), chunk({}, "stop")],
        3200,
      ),
    ]);
    await registerFlowServices({ llm });
    const ui = renderFlow();
    const send = async (text: string) => {
      await type(ui.stdin, text);
      await type(ui.stdin, ENTER);
    };
    const notice = async (part: string) => {
      await waitUntil(
        () => notices().some((n) => n.includes(part)),
        part,
        ui.lastFrame,
      );
      return notices().find((n) => n.includes(part))!;
    };
    try {
      await send("/context");
      const before = await notice("Estimate for the next request");
      expect(before).toContain("Tool definitions");

      await send("list the folder");
      await waitUntil(
        () => ui.allOutput().includes("here."),
        "the reply",
        ui.lastFrame,
      );

      await send("/context");
      const after = await notice("Estimated split");
      expect(after).toContain("Context: 3,210 of 200,000 tokens");
      expect(after).toContain("Tool results");
      expect(after).toContain("Same as the request before");
      expect(after).toContain("Memory:");

      await send("/copy");
      await notice("Copied 18 characters to the clipboard (stand-in).");
      expect(copied).toEqual(["All **done** here."]);
      expect(llm.requests).toHaveLength(2);
    } finally {
      ui.unmount();
    }
  });
});
