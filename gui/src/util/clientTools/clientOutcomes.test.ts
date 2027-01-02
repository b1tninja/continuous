import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  ApplyToFilePayload,
  ChatMessage,
  ModelDescription,
  PromptLog,
  Session,
  ToolCallState,
} from "core";
import { validateMultiEdit } from "core/edit/searchAndReplace/multiEditValidation";
import { executeMultiFindAndReplace } from "core/edit/searchAndReplace/performReplace";
import { EXPLORE_AGENT } from "core/subagents/definitions";
import { serializeTool } from "core/tools";
import { BuiltInToolNames, CLIENT_TOOLS_IMPLS } from "core/tools/builtIn";
import {
  grepSearchTool,
  multiEditTool,
  readFileTool,
  taskListTool,
} from "core/tools/definitions";
import { buildSubagentTool } from "core/tools/definitions/subagent";
import { recordClientOutcome } from "core/tools/permissions/audit/clientOutcome";
import type { ClientOutcomeReport } from "core/tools/permissions/audit/clientOutcomeReport";
import { recordPolicyDecision } from "core/tools/permissions/audit/hook";
import {
  callRows,
  readAuditSession,
} from "core/tools/permissions/audit/reader";
import type { OutcomeEvent } from "core/tools/permissions/audit/record";
import { auditToSteps } from "core/tools/permissions/audit/steps";
import { AuditTrail } from "core/tools/permissions/audit/trail";
import { copyOf } from "core/util";
import { ContinueError, ContinueErrorReason } from "core/util/errors";
import { renderChatMessage } from "core/util/messageContent";
import { detectStuck } from "core/util/stuckSignals";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MockIdeMessenger } from "../../context/MockIdeMessenger";
import {
  closeRuntime,
  switchSession,
} from "../../redux/sessions/runtimesSlice";
import { withSession } from "../../redux/sessions/scope";
import { setConfigResult } from "../../redux/slices/configSlice";
import {
  cancelToolCall,
  errorToolCall,
  newSession,
  sessionSlice,
  setActive,
  updateToolCallOutput,
} from "../../redux/slices/sessionSlice";
import {
  setPromptCacheSetting,
  setToolPolicy,
} from "../../redux/slices/uiSlice";
import { setupStore } from "../../redux/store";
import { callToolById } from "../../redux/thunks/callToolById";
import { cancelStream } from "../../redux/thunks/cancelStream";
import { cancelToolCallThunk } from "../../redux/thunks/cancelToolCall";
import { handleApplyStateUpdate } from "../../redux/thunks/handleApplyStateUpdate";
import { stopResponseThunk } from "../../redux/thunks/paletteCommands";
import { streamNormalInput } from "../../redux/thunks/streamNormalInput";
import { answerSubagentApproval, stopSubagentRun } from "../subagents/registry";
import {
  followDecidedCalls,
  forgetClientOutcomes,
  reportUncheckedCalls,
  WATCHED_SESSION_ACTIONS,
} from "./clientOutcomes";

/*
 * ROADMAP UR2: the tools the chat page runs report how each call ended, and
 * core writes that to the audit trail. The messenger here stands in for
 * core's handlers over a real trail in a temporary folder.
 */

vi.setConfig({ testTimeout: 30000 });

const model: ModelDescription = {
  title: "Claude",
  model: "claude-sonnet-4-6",
  provider: "anthropic",
  underlyingProviderName: "anthropic",
};

let dir: string;
let trail: AuditTrail;
let fileNo = 0;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "client-outcomes-"));
  trail = new AuditTrail({ dir, enabled: true, syncImportant: false });
  forgetClientOutcomes();
  for (const m of ["log", "warn", "error", "debug"] as const) {
    vi.spyOn(console, m).mockImplementation(() => {});
  }
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

type Turn = (signal: AbortSignal) => AsyncGenerator<ChatMessage[]>;
type Call = { id: string; name: string; args: object };

const say = (text: string): Turn =>
  async function* () {
    yield [{ role: "assistant", content: text }];
  };

const calls = (...list: Call[]): Turn =>
  async function* () {
    yield [
      {
        role: "assistant",
        content: "",
        toolCalls: list.map(({ id, name, args }) => ({
          id,
          type: "function" as const,
          function: { name, arguments: JSON.stringify(args) },
        })),
      },
    ];
  };

const block: Turn = async function* (signal) {
  yield [{ role: "assistant", content: "working" }];
  await new Promise<void>((resolve) =>
    signal.aborted
      ? resolve()
      : signal.addEventListener("abort", () => resolve(), { once: true }),
  );
};

const fail: Turn = async function* () {
  throw new Error("the model is unavailable");
};

const CONTENT = "const alpha = 1;\nconst beta = 2;\n";

/** A file of its own per test: an open diff keeps its file locked. */
function edit(id: string, file: string, old = "alpha = 1"): Call {
  return {
    id,
    name: BuiltInToolNames.MultiEdit,
    args: {
      filepath: file,
      edits: [{ old_string: old, new_string: "alpha = 100" }],
    },
  };
}
const newFile = () => `src/f${++fileNo}.ts`;
const tasks = (
  id: string,
  items: unknown = [{ id: "1", text: "A", status: "in_progress" }],
): Call => ({
  id,
  name: BuiltInToolNames.TaskList,
  args: { items },
});
const subagent = (id: string, prompt = "find", agent = "Explore"): Call => ({
  id,
  name: BuiltInToolNames.Subagent,
  args: { agent, prompt, description: prompt },
});

function sessionWith(id: string, pending: Call[] = []): Session {
  return {
    sessionId: id,
    title: id,
    workspaceDirectory: "",
    mode: "agent",
    taskPlan: {
      items: [{ id: "1", text: "A", status: "pending" }],
      updatedAt: "2026-11-06T12:00:00.000Z",
    },
    history: [
      { message: { id: "u", role: "user", content: "hi" }, contextItems: [] },
      ...(pending.length
        ? [
            {
              message: { id: "a", role: "assistant", content: "" },
              contextItems: [],
              toolCallStates: pending.map((c) => ({
                toolCallId: c.id,
                toolCall: {
                  id: c.id,
                  type: "function",
                  function: { name: c.name, arguments: JSON.stringify(c.args) },
                },
                parsedArgs: c.args,
                status: "generated",
              })),
            },
          ]
        : []),
    ],
  } as unknown as Session;
}

function setup(pending: Call[] = []) {
  const messenger = new MockIdeMessenger();
  const store = setupStore({ ideMessenger: messenger });
  store.dispatch(newSession(sessionWith("s1", pending)));
  const config = copyOf(store.getState().config.config);
  config.modelsByRole.chat = [model];
  config.selectedModelByRole.chat = model;
  config.tools = [
    serializeTool(readFileTool),
    serializeTool(grepSearchTool),
    serializeTool(multiEditTool),
    serializeTool(taskListTool),
    buildSubagentTool([EXPLORE_AGENT]),
  ];
  store.dispatch(
    setConfigResult({ config, configLoadInterrupted: false, errors: [] }),
  );
  store.dispatch(
    setPromptCacheSetting({ modelTitle: "Claude", setting: "off" }),
  );
  messenger.responses.readFile = CONTENT;
  messenger.responses["checkpoints/judgeFile"] = { secret: false };
  messenger.responses["subagents/list"] = {
    agents: [EXPLORE_AGENT],
    errors: [],
  };
  messenger.responses["tools/cancel"] = undefined as never;
  messenger.responses.getFileStats = {};
  messenger.responses.getProblems = [];
  messenger.responses.waitForProblems = [];
  messenger.responseHandlers["llm/compileChat"] = async ({ messages }) => ({
    compiledChatMessages: messages,
    didPrune: false,
    contextPercentage: 0.1,
  });

  const h = {
    store,
    messenger,
    parent: [] as Turn[],
    child: {} as Record<string, Turn[]>,
    reports: [] as ClientOutcomeReport[],
    applies: [] as ApplyToFilePayload[],
    /** What the editor does with an edit */
    apply: "accept" as "accept" | "fail" | "reject" | "hold",
    /** What core decides, by call id */
    policy: {} as Record<string, "disabled" | "allowedWithPermission">,
    onDecide: undefined as undefined | (() => Promise<void>),
    dispatch: (action: unknown) => store.dispatch(action as never) as any,
  };

  messenger.responseHandlers["tools/preprocessArgs"] = (async ({
    toolName,
    args,
  }: any) => {
    if (toolName === "list_sessions" || toolName === "send_message") {
      return {
        errorReason: ContinueErrorReason.ToolNotFound,
        errorMessage: `There is no tool named ${toolName}.`,
      };
    }
    if (toolName !== "multi_edit") return {};
    try {
      executeMultiFindAndReplace(CONTENT, validateMultiEdit(args).edits);
    } catch (e) {
      return {
        errorReason: (e as ContinueError).reason,
        errorMessage: (e as Error).message,
      };
    }
    return { preprocessedArgs: { ...args, editingFileContents: CONTENT } };
  }) as never;
  messenger.responseHandlers["tools/evaluatePolicy"] = (async (data: any) => {
    const result = { policy: h.policy[data.callId] ?? data.basePolicy };
    recordPolicyDecision(
      trail,
      {
        session: data.sessionId,
        callId: data.callId,
        toolName: data.toolName,
        parsedArgs: data.parsedArgs,
        agent: data.agent,
      },
      data.basePolicy,
      result,
    );
    await h.onDecide?.();
    return result;
  }) as never;
  messenger.responseHandlers["audit/answer"] = (async (data: any) => {
    trail.answer(data.callId, data.approved);
  }) as never;
  messenger.responseHandlers["tools/call"] = (async ({ toolCall }: any) => {
    trail.answer(toolCall.id, true);
    trail.outcome({ callId: toolCall.id, ran: true, output: "found" });
    return {
      contextItems: [{ name: "Result", description: "", content: "found" }],
    };
  }) as never;
  messenger.post = ((type: string, data: any) => {
    if (type !== "audit/outcome") return;
    h.reports.push(data);
    recordClientOutcome(trail, JSON.parse(JSON.stringify(data)));
  }) as never;
  messenger.responseHandlers.applyToFile = (async (p: ApplyToFilePayload) => {
    h.applies.push(p);
    if (h.apply === "fail") {
      // The editor answers after the tool has returned
      await new Promise((r) => setTimeout(r, 5));
      throw new Error("EPERM: the file is locked");
    }
    if (h.apply === "hold") {
      await h.dispatch(handleApplyStateUpdate({ ...ids(p), status: "done" }));
      return undefined;
    }
    setTimeout(() => {
      void h.dispatch(
        handleApplyStateUpdate({
          ...ids(p),
          status: "closed",
          ...(h.apply === "reject" ? { rejected: true } : {}),
        }),
      );
    }, 5);
    return undefined;
  }) as never;
  messenger.llmStreamChat = async function* (msg, signal) {
    const system = msg.messages.find((m) => m.role === "system");
    const isChild =
      !!system && renderChatMessage(system).includes(", a subagent.");
    const who = renderChatMessage(msg.messages.find((m) => m.role === "user")!);
    const turn = (isChild ? h.child[who] : h.parent)?.shift() ?? say("done");
    yield* turn(signal);
    return undefined as PromptLog | undefined;
  };
  for (const c of pending) {
    trail.decision({
      session: "s1",
      callId: c.id,
      tool: c.name,
      args: JSON.stringify(c.args),
      policy: "allow",
      by: "rules",
    });
  }
  return h;
}
type Harness = ReturnType<typeof setup>;

const ids = ({ streamId, toolCallId, filepath }: ApplyToFilePayload) => ({
  streamId,
  toolCallId,
  filepath,
});

const records = () => readAuditSession(dir, "s1");
const outcomes = () =>
  records().filter((r): r is OutcomeEvent => r.ev === "outcome");
const outcome = (id: string) => outcomes().find((o) => o.callId === id);

function callOf(h: Harness, id: string): ToolCallState | undefined {
  return h.store
    .getState()
    .session.history.flatMap((i) => i.toolCallStates ?? [])
    .find((c) => c.toolCallId === id);
}

async function until(check: () => unknown) {
  for (let i = 0; i < 500 && !check(); i++) {
    await new Promise((r) => setTimeout(r, 10));
  }
  expect(check()).toBeTruthy();
}

async function runTurn(h: Harness, ...turns: Turn[]) {
  h.parent.push(...turns);
  h.dispatch(setActive());
  await h.dispatch(streamNormalInput({}));
}

async function settled(h: Harness) {
  await until(
    () =>
      h.parent.length === 0 &&
      !h.store.getState().session.isStreaming &&
      h.store
        .getState()
        .session.history.flatMap((i) => i.toolCallStates ?? [])
        .every((c) => c.status !== "calling" && c.status !== "generated"),
  );
}

const run = (h: Harness, toolCallId: string, isAutoApproved = true) =>
  h.dispatch(callToolById({ toolCallId, isAutoApproved }));

/** Every allowed call has exactly one outcome. */
function expectFullCoverage(atLeast: number) {
  const allowed = callRows(records()).filter((r) => r.policy === "allow");
  expect(allowed.length).toBeGreaterThanOrEqual(atLeast);
  const decided = outcomes().filter((o) => !o.undecided);
  expect(decided.map((o) => o.callId).sort()).toEqual(
    callRows(records())
      .map((r) => r.callId)
      .sort(),
  );
}

describe("a session whose tools run in the page", () => {
  it("records a failed multi_edit with its error", async () => {
    const h = setup();
    h.apply = "fail";
    const file = newFile();
    await runTurn(h, calls(edit("e1", file)), say("gave up"));
    await settled(h);
    expect(outcome("e1")).toMatchObject({
      tool: "multi_edit",
      ran: true,
      exit: 1,
      errType: "apply-failed",
      agent: { kind: "main" },
    });
    expect(outcome("e1")!.errSig).toContain("the apply step failed");
    expect(outcome("e1")!.errSig).toContain("EPERM: the file is locked");
  });

  it("leaves no allowed call without an outcome", async () => {
    const h = setup();
    h.child.find = [
      calls({ id: "g1", name: "grep_search", args: { query: "x" } }),
      say("found it"),
    ];
    h.child.broken = [fail];
    h.policy.denied = "disabled";
    await runTurn(
      h,
      calls(tasks("t1"), tasks("t2", "not a list"), subagent("a1")),
      calls(subagent("a2", "broken"), subagent("a3", "x", "Nobody")),
      calls(subagent("denied")),
      calls(edit("e1", newFile())),
      say("all done"),
    );
    await settled(h);
    expectFullCoverage(6);
    expect(outcome("t1")).toMatchObject({ ran: true });
    expect(outcome("t1")!.exit).toBeUndefined();
    expect(outcome("t1")!.outHash).toBeTruthy();
    expect(outcome("t1")!.errType).toBeUndefined();
    expect(outcome("t2")).toMatchObject({
      ran: true,
      exit: 1,
      errType: "invalid-arguments",
    });
    expect(outcome("a1")!.subagent).toEqual({ status: "completed", calls: 1 });
    expect(outcome("a2")).toMatchObject({
      exit: 1,
      errSig: "the model is unavailable",
      errType: "subagent-failed",
      subagent: { status: "failed", calls: 0 },
    });
    expect(outcome("a3")).toMatchObject({ exit: 1 });
    expect(outcome("denied")).toMatchObject({ ran: false });
    expect(outcome("e1")).toMatchObject({ ran: true });
    expect(outcome("e1")!.exit).toBeUndefined();
  });

  it.each([
    ["its apply fails", "fail", "alpha = 1", "apply-failed"],
    [
      "its old text is not in the file",
      "accept",
      "gamma_missing = 42",
      "not-found",
    ],
  ] as const)(
    "detectStuck fires when the same edit fails three times: %s",
    async (_, apply, old, errType) => {
      const h = setup();
      h.apply = apply;
      const file = newFile();
      await runTurn(
        h,
        calls(edit("e1", file, old)),
        calls(edit("e2", file, old)),
        calls(edit("e3", file, old)),
        say("stuck"),
      );
      await settled(h);
      expect(new Set(outcomes().map((o) => o.errSig)).size).toBe(1);
      expect(outcomes().map((o) => o.errType)).toEqual([
        errType,
        errType,
        errType,
      ]);
      const verdict = detectStuck(auditToSteps(records()));
      expect(verdict.level).toBe("stuck");
      expect(verdict.signals).toContainEqual(
        expect.objectContaining({ kind: "repeat-error", count: 3 }),
      );
    },
  );
});

describe("arguments that cannot be read", () => {
  const raw = (id: string, name: string, text: string): Turn =>
    async function* () {
      yield [
        {
          role: "assistant",
          content: "",
          toolCalls: [
            { id, type: "function", function: { name, arguments: text } },
          ],
        },
      ];
    };

  it("are recorded without a decision, the same way each time", async () => {
    const h = setup();
    const cut = '{"filepath":"src/a.ts","edits":[{"old_string":"hidden text';
    await runTurn(
      h,
      raw("e1", "multi_edit", cut),
      raw("e2", "multi_edit", cut),
      raw("e3", "multi_edit", cut),
      raw("t1", "task_list", '{"items": [ hidden'),
      raw("r1", "read_file", '{"filepath": "hidden'),
      say("gave up"),
    );
    await settled(h);
    expect(outcomes().map((o) => o.callId)).toEqual(["e1", "e2", "e3", "t1"]);
    for (const o of outcomes()) {
      expect(o).toMatchObject({
        ran: false,
        undecided: true,
        errType: "invalid-arguments",
      });
      expect(o.errSig).not.toContain("hidden");
    }
    expect(
      new Set(
        outcomes()
          .slice(0, 3)
          .map((o) => o.errSig),
      ).size,
    ).toBe(1);
    expect(detectStuck(auditToSteps(records().slice(0, 3))).level).toBe(
      "stuck",
    );
  });

  it.each([
    ["Invalid JSON", "invalid-arguments", "multi_edit did not run: the"],
    ["Incomplete arguments", "invalid-arguments", "multi_edit did not run"],
    ["Tool call not read", "invalid-arguments", "multi_edit did not run"],
    ["Not checked in time", "timeout", "the words"],
  ])("%s is %s", (name, errType, start) => {
    const h = setup([edit("e1", newFile())]);
    // setup decided the call; this one has no decision
    trail.outcome({ callId: "e1", ran: false });
    const before = callOf(h, "e1")!;
    h.dispatch(
      errorToolCall({
        toolCallId: "e1",
        output: [{ name, description: "", content: "the words" }],
      }),
    );
    reportUncheckedCalls(
      { getState: h.store.getState, ideMessenger: h.messenger },
      [before],
    );
    expect(outcomes()[1].errType).toBe(errType);
    expect(outcomes()[1].errSig).toContain(start);
  });

  it("a subagent call without a prompt is invalid arguments", async () => {
    const h = setup([subagent("a1", "")]);
    await run(h, "a1");
    expect(outcome("a1")).toMatchObject({
      exit: 1,
      errType: "invalid-arguments",
    });
  });
});

describe("every client tool", () => {
  it("reports a failure", async () => {
    const list = CLIENT_TOOLS_IMPLS.map((name, i) => ({
      id: `c${i}`,
      name,
      args: {},
    }));
    const h = setup(list);
    for (const c of list) {
      h.store.getState().session.streamAborter.abort();
      await run(h, c.id);
    }
    expect(outcomes().map((o) => [o.tool, o.exit])).toEqual(
      CLIENT_TOOLS_IMPLS.map((name) => [name, 1]),
    );
  });

  it("reports an edit the editor finished before the tool returned", async () => {
    const h = setup([edit("e1", newFile())]);
    h.messenger.responseHandlers.applyToFile = (async (
      p: ApplyToFilePayload,
    ) => {
      void h.dispatch(handleApplyStateUpdate({ ...ids(p), status: "closed" }));
    }) as never;
    h.store.getState().session.streamAborter.abort();
    await run(h, "e1");
    expect(h.reports).toHaveLength(1);
    expect(h.reports[0]).toMatchObject({ result: "done" });
    expect(h.reports[0].output).toContain("Successfully edited");
  });

  it("watches only actions the session slice has", () => {
    const real: string[] = Object.values(sessionSlice.actions).map(
      (a) => a.type,
    );
    expect(WATCHED_SESSION_ACTIONS.filter((t) => !real.includes(t))).toEqual(
      [],
    );
  });
});

describe("a call that is cancelled", () => {
  it("an edit rejected in the editor", async () => {
    const h = setup([edit("e1", newFile())]);
    h.apply = "reject";
    await run(h, "e1");
    await until(() => outcome("e1"));
    expect(outcome("e1")).toMatchObject({ ran: true, cancelled: true });
  });

  it("an edit rejected in the chat, before the editor closes it", async () => {
    const h = setup([edit("e1", newFile())]);
    h.apply = "hold";
    await run(h, "e1");
    await until(() => h.applies.length);
    expect(outcome("e1")).toBeUndefined();
    h.dispatch(cancelToolCall({ toolCallId: "e1" }));
    await until(() => outcome("e1"));
    await h.dispatch(
      handleApplyStateUpdate({ ...ids(h.applies[0]), status: "closed" }),
    );
    expect(h.reports).toHaveLength(1);
    expect(outcome("e1")).toMatchObject({ ran: true, cancelled: true });
  });

  it("an edit stopped while its checkpoint was taken", async () => {
    const h = setup([edit("e1", newFile())]);
    h.messenger.responseHandlers["checkpoints/judgeFile"] = async () => {
      h.dispatch(cancelToolCall({ toolCallId: "e1" }));
      return { secret: false };
    };
    await run(h, "e1");
    expect(outcome("e1")).toMatchObject({ ran: false, cancelled: true });
  });

  it("a tool stopped while it runs, without waiting for it", async () => {
    const h = setup([edit("e1", newFile())]);
    let release!: () => void;
    let reading = false;
    h.messenger.responseHandlers["checkpoints/judgeFile"] = async () => ({
      secret: true,
    });
    h.messenger.responseHandlers.readFile = () =>
      new Promise((resolve) => {
        reading = true;
        release = () => resolve("nothing like it");
      });
    const running = run(h, "e1");
    await until(() => reading);
    await h.dispatch(stopResponseThunk());
    await until(() => outcome("e1"));
    release();
    await running;
    expect(h.reports).toHaveLength(1);
    expect(outcome("e1")).toMatchObject({ ran: true, cancelled: true });
  });

  it("an allowed call whose turn was stopped while it was decided", async () => {
    const h = setup();
    h.onDecide = async () => {
      await h.dispatch(cancelStream());
    };
    await runTurn(h, calls(tasks("t1")));
    expect(outcome("t1")).toMatchObject({ ran: false, cancelled: true });
  });

  it("an allowed call the turn left unstarted", () => {
    const h = setup([tasks("t1")]);
    const end = followDecidedCalls(
      { getState: h.store.getState, ideMessenger: h.messenger },
      [
        {
          policy: "allowedWithoutPermission",
          toolCallState: callOf(h, "t1")!,
        },
      ],
    );
    end();
    expect(outcome("t1")).toMatchObject({ ran: false, cancelled: true });
  });

  it("an allowed call refused after its decision, as a Loop hold does", async () => {
    const h = setup([tasks("t1")]);
    followDecidedCalls(
      { getState: h.store.getState, ideMessenger: h.messenger },
      [{ policy: "allowedWithoutPermission", toolCallState: callOf(h, "t1")! }],
    );
    h.dispatch(errorToolCall({ toolCallId: "t1" }));
    h.dispatch(
      updateToolCallOutput({
        toolCallId: "t1",
        contextItems: [
          { name: "Loop mode", description: "", content: "Held for approval" },
        ],
      }),
    );
    await until(() => outcome("t1"));
    expect(outcome("t1")).toMatchObject({
      ran: false,
      errSig: "Held for approval",
      errType: "not-started",
    });
  });

  it("an ask the person declines keeps the one refusal", async () => {
    const h = setup();
    h.store.dispatch(
      setToolPolicy({ toolName: "subagent", policy: "allowedWithPermission" }),
    );
    await runTurn(h, calls(subagent("a1")));
    await h.dispatch(cancelToolCallThunk({ toolCallId: "a1" }));
    expect(outcomes()).toHaveLength(1);
    expect(callRows(records())[0]).toMatchObject({
      policy: "deny",
      ran: false,
    });
  });

  it("an ask the person approves records the approval", async () => {
    const h = setup();
    h.store.dispatch(
      setToolPolicy({ toolName: "subagent", policy: "allowedWithPermission" }),
    );
    h.child.find = [say("here")];
    await runTurn(h, calls(subagent("a1")));
    await run(h, "a1", false);
    expect(callRows(records())[0]).toMatchObject({
      policy: "allow",
      by: "person",
      ran: true,
    });
  });

  it("an open edit whose session is replaced", async () => {
    const h = setup([edit("e1", newFile())]);
    h.apply = "hold";
    await run(h, "e1");
    h.dispatch(newSession());
    await until(() => outcome("e1"));
    expect(outcome("e1")).toMatchObject({ ran: true, cancelled: true });
  });
});

describe("calls of a session that is not on screen", () => {
  it("an edit goes on while parked and ends in its own session", async () => {
    const h = setup([edit("e1", newFile())]);
    h.apply = "hold";
    const scoped = (a: unknown) => h.dispatch(withSession("s1", a as never));
    await scoped(callToolById({ toolCallId: "e1", isAutoApproved: true }));
    h.dispatch(switchSession({ load: sessionWith("s2") }));
    h.dispatch(cancelToolCall({ toolCallId: "e1" }));
    await new Promise((r) => setTimeout(r, 20));
    expect(outcome("e1")).toBeUndefined();
    await scoped(
      handleApplyStateUpdate({ ...ids(h.applies[0]), status: "closed" }),
    );
    expect(outcome("e1")).toMatchObject({ session: "s1", ran: true });
    expect(outcome("e1")!.cancelled).toBeUndefined();
  });

  it("closing the parked session cancels its open edit", async () => {
    const h = setup([edit("e1", newFile())]);
    h.apply = "hold";
    await run(h, "e1");
    h.dispatch(switchSession({ load: sessionWith("s2") }));
    h.dispatch(closeRuntime("s1", "closed"));
    await until(() => outcome("e1"));
    expect(outcome("e1")).toMatchObject({ cancelled: true });
  });
});

describe("subagents", () => {
  const grep = (id: string): Call => ({
    id,
    name: "grep_search",
    args: { query: "x" },
  });

  it("stopped from its card", async () => {
    const h = setup();
    h.child.find = [calls(grep("g1")), block];
    const turn = runTurn(h, calls(subagent("a1")), say("ok"));
    await until(() => callOf(h, "a1")?.subagent?.text === "working");
    stopSubagentRun("a1");
    await turn;
    expect(outcome("a1")).toMatchObject({
      ran: true,
      cancelled: true,
      subagent: { status: "cancelled", calls: 1 },
    });
  });

  it("stopped with the parent's Stop", async () => {
    const h = setup();
    h.child.find = [calls(grep("g1")), block];
    const turn = runTurn(h, calls(subagent("a1")));
    await until(() => callOf(h, "a1")?.subagent?.text === "working");
    await h.dispatch(stopResponseThunk());
    await turn;
    expect(h.reports).toHaveLength(1);
    expect(outcome("a1")).toMatchObject({
      cancelled: true,
      subagent: { status: "cancelled", calls: 1 },
    });
  });

  it("ended because its session was replaced", async () => {
    const h = setup([subagent("a1")]);
    h.child.find = [calls(grep("g1")), block];
    const running = run(h, "a1");
    await until(() => callOf(h, "a1")?.subagent?.text === "working");
    h.dispatch(newSession());
    await running;
    expect(outcome("a1")).toMatchObject({
      cancelled: true,
      subagent: { status: "cancelled", calls: 1 },
    });
  });

  it("interrupted by a reload of its session", async () => {
    const h = setup([subagent("a1")]);
    h.child.find = [block];
    const running = run(h, "a1");
    await until(() => callOf(h, "a1")?.subagent?.text === "working");
    const saved = JSON.parse(
      JSON.stringify(h.store.getState().session.history),
    );
    h.dispatch(newSession({ ...sessionWith("s1"), history: saved }));
    await running;
    expect(outcome("a1")!.subagent).toEqual({
      status: "interrupted",
      calls: 0,
    });
  });

  it("at its turn limit", async () => {
    const h = setup();
    h.messenger.responses["subagents/list"] = {
      agents: [{ ...EXPLORE_AGENT, maxTurns: 1 }],
      errors: [],
    };
    h.child.find = [calls(grep("g1")), say("partial report")];
    await runTurn(h, calls(subagent("a1")));
    expect(outcome("a1")!.subagent).toEqual({ status: "partial", calls: 1 });
  });

  it("calls answered inside a subagent have outcomes of their own", async () => {
    const h = setup();
    h.child.one = [
      calls({ id: "l1", name: "list_sessions", args: {} }),
      calls({
        id: "m1",
        name: "send_message",
        args: { to: "nobody", message: "hi" },
      }),
      calls({
        id: "m2",
        name: "send_message",
        args: { to: "a2", message: "hi" },
      }),
      calls({
        id: "m3",
        name: "send_message",
        args: { to: "a2", message: "again" },
      }),
    ];
    h.child.two = [block];
    const turn = runTurn(
      h,
      calls(subagent("a1", "one"), subagent("a2", "two")),
    );
    const answer = async (id: string, allowed: boolean) => {
      await until(() =>
        callOf(h, "a1")?.subagent?.pendingApproval?.id.endsWith(id),
      );
      answerSubagentApproval(`a1:${id}`, allowed);
    };
    await answer("m1", true);
    await answer("m2", false);
    await until(() =>
      callOf(h, "a1")?.subagent?.pendingApproval?.id.endsWith("m3"),
    );
    stopSubagentRun("a1");
    stopSubagentRun("a2");
    await turn;

    expect(outcome("l1")).toMatchObject({
      ran: true,
      agent: { id: "sub-a1", kind: "subagent" },
    });
    expect(outcome("m1")).toMatchObject({ ran: true, exit: 1 });
    expect(outcome("m1")!.errSig).toContain("No subagent with id");
    const rows = Object.fromEntries(
      callRows(records()).map((r) => [r.callId, r]),
    );
    expect(rows.m1).toMatchObject({ policy: "allow", by: "person" });
    expect(rows.m2).toMatchObject({ policy: "deny", by: "person", ran: false });
    expect(outcome("m3")).toMatchObject({ ran: false, cancelled: true });
    expectFullCoverage(2);
  });

  it("messaging calls still pass the policy check and their own validation", async () => {
    const h = setup();
    const send = (id: string, args: object): Call => ({
      id,
      name: "send_message",
      args,
    });
    h.store.dispatch(
      setToolPolicy({
        toolName: "send_message",
        policy: "allowedWithoutPermission",
      }),
    );
    h.policy.denied = "disabled";
    const pre = h.messenger.responseHandlers["tools/preprocessArgs"]!;
    h.messenger.responseHandlers["tools/preprocessArgs"] = (async (
      data: any,
    ) => {
      if (data.toolName === "grep_search") {
        return {
          errorReason: ContinueErrorReason.ToolNotFound,
          errorMessage: "There is no tool named grep_search.",
        };
      }
      if (data.args?.message === "checked") {
        return {
          errorReason: ContinueErrorReason.Unspecified,
          errorMessage: "refused by the check",
        };
      }
      return pre(data);
    }) as never;
    h.child.one = [
      calls(
        send("denied", { to: "a2", message: "hi" }),
        send("checked", { to: "a2", message: "checked" }),
        send("wrong", { to: "a2", message: { text: "hi" } }),
        send("ok", { to: "a2", message: "hi" }),
        grep("g1"),
      ),
      block,
    ];
    h.child.two = [block];
    const turn = runTurn(
      h,
      calls(subagent("a1", "one"), subagent("a2", "two")),
    );
    await until(() => callOf(h, "a1")?.subagent?.text === "working");
    const statuses = callOf(h, "a1")!.subagent!.toolCalls.map((c) => c.status);
    stopSubagentRun("a1");
    stopSubagentRun("a2");
    await turn;
    expect(statuses).toEqual([
      "errored",
      "errored",
      "errored",
      "done",
      "errored",
    ]);
    expect(outcome("denied")).toMatchObject({ ran: false });
    expect(outcome("wrong")!.errSig).toContain("The message is empty");
    expect(outcome("ok")).toMatchObject({ ran: true });
    // Refused before any decision
    const decided = callRows(records()).map((r) => r.callId);
    expect(decided).not.toContain("checked");
    expect(decided).not.toContain("g1");
  });

  it("a subagent started alone is not given the messaging tools", async () => {
    const h = setup();
    h.child.find = [
      calls({ id: "l1", name: "list_sessions", args: {} }),
      say("done"),
    ];
    await runTurn(h, calls(subagent("a1")));
    expect(callOf(h, "a1")!.subagent!.toolCalls[0].status).toBe("errored");
    expect(records().some((r) => "callId" in r && r.callId === "l1")).toBe(
      false,
    );
  });
});

describe("reporting never gets in the tool's way", () => {
  it("a messenger that throws changes nothing", async () => {
    const h = setup([tasks("t1"), tasks("t2", "nope")]);
    h.messenger.post = ((type: string) => {
      if (type === "audit/outcome") throw new Error("gone");
    }) as never;
    h.store.getState().session.streamAborter.abort();
    await run(h, "t1");
    await run(h, "t2");
    expect(callOf(h, "t1")!.status).toBe("done");
    expect(callOf(h, "t2")!.status).toBe("errored");
  });

  it("is posted, never requested", async () => {
    const h = setup([tasks("t1")]);
    const request = vi.spyOn(h.messenger, "request");
    h.store.getState().session.streamAborter.abort();
    await run(h, "t1");
    expect(h.reports).toHaveLength(1);
    expect(request.mock.calls.map((c) => c[0])).not.toContain("audit/outcome");
  });
});
