import fs from "fs";
import type { AddressInfo } from "net";
import os from "os";
import path from "path";

import express from "express";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetLoopMemory } from "../loop/loopSession.js";
import { resetPolicyLevels } from "../permissions/policyLevels.js";
import { services } from "../services/index.js";
import {
  createSession,
  getSessionLoop,
  updateSessionLoop,
} from "../session.js";
import { savePlan } from "../tools/presentPlan.js";
import {
  messageText,
  partialHeldTurn,
  registerFlowServices,
  resetFlowState,
  ScriptedLlm,
  testModel,
  textTurn,
  waitUntil,
} from "../ui/__tests__/TUIChat.flowHarness.js";

import type { ServerState } from "./serve.helpers.js";
import { registerMessageRoutes } from "./serve.messages.js";

describe("cn serve: a turn whose stream stalled", () => {
  let cwd: string;
  let server: ReturnType<express.Express["listen"]>;
  let state: ServerState;
  let base: string;
  let idle = 0;

  async function start(llm: ScriptedLlm) {
    await registerFlowServices({ llm, mode: "normal" });
    await services.toolPermissions.doInitialize({
      mode: "normal",
      isHeadless: true,
    });
    const session = createSession([]);
    await services.chatHistory.initialize(session, false);
    state = {
      session,
      config: {},
      model: testModel,
      isProcessing: false,
      lastActivity: Date.now(),
      currentAbortController: null,
      serverRunning: true,
      pendingPermission: null,
    };
    const app = express();
    app.use(express.json());
    registerMessageRoutes(app, {
      state,
      llmApi: llm.api,
      syncSessionHistory: () => {
        state.session.history = services.chatHistory.getHistory();
      },
      onIdle: async () => {
        idle++;
      },
    });
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  /** Posts a message and waits until the server has nothing left to do. */
  async function post(body: object) {
    const before = idle;
    const res = await fetch(`${base}/message`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    expect(res.status).toBe(200);
    await waitUntil(
      () => idle > before,
      "the turn to end",
      () => undefined,
    );
  }

  const said = (role: string) =>
    services.chatHistory
      .getHistory()
      .filter((h) => h.message.role === role)
      .map((h) => messageText(h.message as any));

  const stalling = () => partialHeldTurn("Half a", " reply").turn;

  beforeEach(async () => {
    await resetFlowState();
    resetPolicyLevels();
    updateSessionLoop(undefined);
    resetLoopMemory();
    idle = 0;
    cwd = fs.mkdtempSync(path.join(os.tmpdir(), "cn-serve-stall-"));
    vi.spyOn(process, "cwd").mockReturnValue(cwd);
    vi.stubEnv("CONTINUE_STREAM_STALL_SECONDS", "0.2");
  });

  afterEach(async () => {
    state.serverRunning = false;
    await new Promise((r) => server?.close(r));
    updateSessionLoop(undefined);
    resetLoopMemory();
    await resetFlowState();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    fs.rmSync(cwd, { recursive: true, force: true });
  });

  it("names the stall in the history and does not retry the request", async () => {
    const llm = new ScriptedLlm([stalling(), textTurn("All of it.")]);
    await start(llm);
    await post({ message: "Explain the parser" });

    expect(llm.requests).toHaveLength(1);
    expect(said("user").join("\n")).toContain("Explain the parser");
    expect(said("assistant")).toHaveLength(1);
    expect(said("assistant")[0]).toMatch(
      /^Error: The model's stream stalled: it was silent for \d+ seconds in the middle of its reply, so the request was ended and not retried\./,
    );
    expect(said("assistant")[0]).not.toContain("shown above");
    expect(state.isProcessing).toBe(false);

    // The next message is answered as usual
    await post({ message: "continue" });
    expect(llm.requests).toHaveLength(2);
    expect(said("assistant").at(-1)).toContain("All of it.");
  }, 60000);

  it("stops a running loop, naming the stall, until it is resumed", async () => {
    const llm = new ScriptedLlm([stalling()]);
    await start(llm);
    await savePlan(
      { title: "Two things", plan: "Do them.", todos: ["First", "Second"] },
      cwd,
    );
    await post({ loopAction: "start" });

    expect(llm.requests).toHaveLength(1);
    const loop = getSessionLoop()!;
    expect(loop.status).toBe("stopped");
    expect(loop.stopReason).toBe("stopped");
    expect(loop.stopDetail).toMatch(
      /^The model's stream stalled: .* so the loop stopped\. Resume to go on\.$/,
    );
    expect(loop.items[0].status).toBe("pending");
    expect(said("assistant").at(-1)).toContain("stream stalled");
  }, 60000);

  it("reports any other failure as before", async () => {
    const llm = new ScriptedLlm([
      async () => {
        throw new Error("invalid request shape");
      },
    ]);
    await start(llm);
    await savePlan(
      { title: "One thing", plan: "Do it.", todos: ["First"] },
      cwd,
    );
    await post({ loopAction: "start" });
    expect(getSessionLoop()?.stopDetail).toBe(
      "A turn failed while the loop was running. Resume to go on.",
    );
    expect(said("assistant").at(-1)).toMatch(/^Error: .*invalid request shape/);
  }, 60000);
});
