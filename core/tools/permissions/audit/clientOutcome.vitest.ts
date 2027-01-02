import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  EditNotAppliedReason,
  editFailureCauseOf,
  editFailureResult,
  repeatedEditResult,
  type EditFailureCause,
} from "../../../edit/editFailure";
import { validateMultiEdit } from "../../../edit/searchAndReplace/multiEditValidation";
import type { ContinueError } from "../../../util/errors";
import { canarySecrets } from "../../../util/secretScan/canary";
import { detectStuck } from "../../../util/stuckSignals";
import { CLIENT_TOOLS_IMPLS } from "../../builtIn";
import { GUI_ONLY_TOOLS } from "../../definitions/sessionMessaging";
import { recordClientOutcome } from "./clientOutcome";
import {
  editErrorLine,
  editErrorType,
  isWebviewTool,
  MAX_REPORTED_ERROR_CHARS,
  type ClientOutcomeReport,
} from "./clientOutcomeReport";
import { isAuditErrorType } from "./errorType";
import { auditCallDetail } from "./listing";
import { callRows, readAuditSession } from "./reader";
import {
  errorSignature,
  MAX_ERROR_SIGNATURE_CHARS,
  type OutcomeEvent,
} from "./record";
import { auditToSteps } from "./steps";
import { AuditTrail } from "./trail";

let dir: string;
let trail: AuditTrail;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "client-outcome-"));
  trail = new AuditTrail({ dir, enabled: true, syncImportant: false });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const EDIT = {
  filepath: "src/a.ts",
  edits: [{ old_string: "a = 1", new_string: "a = 2" }],
};

function decide(
  callId: string,
  tool = "multi_edit",
  policy: "allow" | "ask" = "allow",
) {
  trail.decision({
    session: "s1",
    callId,
    tool,
    args: JSON.stringify(EDIT),
    policy,
    by: "rules",
    agent: { id: "main-s1", kind: "main" },
  });
}

function report(callId: string, over: Partial<ClientOutcomeReport> = {}) {
  return recordClientOutcome(trail, {
    callId,
    tool: "multi_edit",
    result: "done",
    started: true,
    ...over,
  });
}

const records = () => readAuditSession(dir, "s1");
const outcomes = () =>
  records().filter((r): r is OutcomeEvent => r.ev === "outcome");

describe("the outcome of a call the chat page ran", () => {
  it("a success is written as core writes one, under its decision", () => {
    decide("c1");
    report("c1", { output: "Successfully edited src/a.ts", durMs: 12 });
    const [o] = outcomes();
    expect(o).toMatchObject({
      callId: "c1",
      session: "s1",
      tool: "multi_edit",
      ran: true,
      durMs: 12,
      outBytes: 28,
      agent: { id: "main-s1" },
    });
    expect(o.outHash).toBeTruthy();
    expect(o.exit).toBeUndefined();
    expect(JSON.stringify(o)).not.toContain("Successfully");
  });

  it("a failure has exit 1 and its first error line", () => {
    decide("c1");
    report("c1", { result: "errored", error: "\n  disk is full\nmore" });
    expect(outcomes()[0]).toMatchObject({
      ran: true,
      exit: 1,
      errSig: "disk is full",
    });
  });

  it("a failure with no text still reads as a failure", () => {
    decide("c1");
    report("c1", { result: "errored", error: "  " });
    expect(outcomes()[0]).toMatchObject({
      exit: 1,
      errSig: "multi_edit failed",
    });
  });

  it("every tool the page runs is accepted", () => {
    const tools = [
      ...CLIENT_TOOLS_IMPLS,
      ...GUI_ONLY_TOOLS.map((t) => t.function.name),
    ];
    tools.forEach((tool, i) => {
      expect(isWebviewTool(tool)).toBe(true);
      decide(`c${i}`, tool);
      report(`c${i}`, { tool });
    });
    const rows = callRows(records());
    expect(rows).toHaveLength(tools.length);
    expect(rows.filter((r) => !r.outcome)).toEqual([]);
  });

  it("a cancel says so, with whether the call had started", () => {
    decide("c1");
    decide("c2");
    report("c1", { result: "cancelled" });
    report("c2", { result: "cancelled", started: false });
    expect(outcomes()[0]).toMatchObject({ ran: true, cancelled: true });
    expect(outcomes()[0].exit).toBeUndefined();
    expect(outcomes()[1]).toMatchObject({ ran: false, cancelled: true });
    expect(auditToSteps(records())).toEqual([]);
    expect(
      auditCallDetail(dir, { session: "s1", callId: "c1" })?.outcome?.cancelled,
    ).toBe(true);
  });

  it("a subagent's status and call count are kept and shown", () => {
    decide("c1", "subagent");
    report("c1", {
      tool: "subagent",
      result: "errored",
      error: "model unavailable",
      subagent: { status: "failed", calls: 7 },
    });
    expect(outcomes()[0].subagent).toEqual({ status: "failed", calls: 7 });
    expect(
      auditCallDetail(dir, { session: "s1", callId: "c1" })?.outcome?.subagent,
    ).toEqual({ status: "failed", calls: 7 });
  });

  it("drops a subagent field that is not one", () => {
    decide("c1", "subagent");
    decide("c2");
    report("c1", {
      tool: "subagent",
      subagent: { status: "running", calls: 1 },
    });
    report("c2", { subagent: { status: "completed", calls: 1 } });
    expect(outcomes().map((o) => o.subagent)).toEqual([undefined, undefined]);
  });
});

describe("asks", () => {
  it("an ask the person approved gets their answer", () => {
    decide("c1", "subagent", "ask");
    expect(report("c1", { tool: "subagent", approved: true })).toBe(true);
    const [row] = callRows(records());
    expect(row).toMatchObject({ policy: "allow", by: "person", ran: true });
  });

  it("an edit that ran unasked is not recorded as the person's approval", () => {
    decide("c1", "multi_edit", "ask");
    expect(report("c1")).toBe(false);
    const [row] = callRows(records());
    expect(row.decisions).toHaveLength(1);
    expect(row.ran).toBe(true);
  });

  it("a declined ask is the person's refusal", () => {
    decide("c1", "send_message", "ask");
    report("c1", { tool: "send_message", result: "declined", started: false });
    expect(callRows(records())[0]).toMatchObject({
      policy: "deny",
      by: "person",
      ran: false,
    });
  });

  it("a call held before it started did not run", () => {
    decide("c1");
    report("c1", { result: "errored", started: false, error: "Held" });
    expect(outcomes()[0]).toMatchObject({ ran: false, errSig: "Held" });
  });
});

describe("what core refuses", () => {
  it("writes one outcome per decision", () => {
    decide("c1");
    report("c1");
    report("c1", { result: "errored", error: "late" });
    expect(outcomes()).toHaveLength(1);
  });

  it("ignores an unknown call, another tool, and malformed reports", () => {
    decide("core", "run_terminal_command");
    decide("c1");
    report("nobody");
    report("core", { tool: "run_terminal_command" });
    report("core", { tool: "multi_edit" });
    report("c1", { tool: "task_list" });
    for (const bad of [undefined, null, "x", {}, { callId: "c1" }]) {
      expect(recordClientOutcome(trail, bad)).toBe(false);
    }
    report("c1", { result: "great" as never });
    expect(outcomes()).toEqual([]);
  });

  it("copies no field it does not know", () => {
    decide("c1");
    report("c1", { session: "other", exit: 9, durMs: -5 } as never);
    const [o] = outcomes();
    expect(o.session).toBe("s1");
    expect(o.exit).toBeUndefined();
    expect(o.durMs).toBeGreaterThanOrEqual(0);
  });

  it("does nothing when the trail is off", () => {
    const off = new AuditTrail({ dir, enabled: false });
    expect(
      recordClientOutcome(off, {
        callId: "c1",
        tool: "multi_edit",
        result: "done",
        started: true,
      }),
    ).toBe(false);
    expect(records()).toEqual([]);
  });
});

describe("the error text", () => {
  it("is masked before its digits are normalised", () => {
    const canaries = canarySecrets();
    canaries.all.forEach((secret, i) => {
      decide(`c${i}`);
      report(`c${i}`, { result: "errored", error: `bad value ${secret} here` });
    });
    for (const o of outcomes()) {
      expect(o.errSig).toContain("«masked:");
    }
  });

  it("is masked first for every outcome, whoever wrote it", () => {
    for (const secret of canarySecrets().all) {
      const sig = errorSignature(`\n bad value ${secret} here\nmore`);
      expect(sig).toMatch(/^bad value «masked:[^»]+» here$/);
    }
    const body = "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7";
    const pem = `bad key -----BEGIN PRIVATE KEY-----\n${body}\n${body}\n-----END PRIVATE KEY-----`;
    expect(errorSignature(pem)).toBe("bad key «masked:private-key»");
  });

  it("loses terminal colours and control characters", () => {
    expect(errorSignature("\u001b[31mFAIL\u001b[0m a\u0007b\u202ec\rd")).toBe(
      "FAIL a b c d",
    );
    expect(errorSignature("   ")).toBe("");
  });

  it("is bounded", () => {
    decide("c1");
    report("c1", {
      result: "errored",
      error: "word ".repeat(MAX_REPORTED_ERROR_CHARS),
    });
    expect(outcomes()[0].errSig!.length).toBeLessThanOrEqual(
      MAX_ERROR_SIGNATURE_CHARS + " [cut]".length,
    );
  });
});

describe("an edit's error line", () => {
  const base = { tool: "multi_edit", file: "src/a.ts" };
  const notFound = editFailureResult({
    ...base,
    cause: "not-found",
    detail: 'old_string was not found. Its first line: "secret code"',
  });

  it("is the first line, which names the file and the cause", () => {
    expect(editErrorLine(notFound)).toBe(
      "multi_edit did not change src/a.ts: the old text was not found in the file.",
    );
  });

  it("adds the failing step's words when the first line names no cause", () => {
    expect(
      editErrorLine(
        editFailureResult({ ...base, cause: "apply-failed", detail: "EPERM" }),
      ),
    ).toBe("multi_edit did not change src/a.ts: the apply step failed. EPERM.");
    expect(
      editErrorLine(
        editFailureResult({
          ...base,
          file: "C:\\w\\a.ts",
          cause: "other",
          detail: "boom",
        }),
      ),
    ).toBe("multi_edit did not change C:\\w\\a.ts. boom.");
    expect(
      editErrorLine(editFailureResult({ ...base, cause: "apply-failed" })),
    ).toBe(
      "multi_edit did not change src/a.ts: the apply step failed and gave no reason.",
    );
    expect(editErrorLine(editFailureResult({ ...base, cause: "other" }))).toBe(
      "multi_edit did not change src/a.ts.",
    );
    expect(
      editErrorLine(
        editFailureResult({
          ...base,
          cause: "apply-failed",
          notApplied: EditNotAppliedReason.NoEditor,
        }),
      ),
    ).toContain("No editor could be opened");
  });

  it.each([
    { edits: [{ old_string: "private code" }] },
    { edits: [{ new_string: "private code" }] },
    { edits: [{ old_string: "private code", oldString: "other" }] },
    { edits: "private code" },
    { edits: [] },
  ])("leaves out the edit text a refusal quotes (%#)", (args) => {
    let refused: ContinueError | undefined;
    try {
      validateMultiEdit({ filepath: base.file, ...args });
    } catch (e) {
      refused = e as ContinueError;
    }
    const line = editErrorLine(
      editFailureResult({
        ...base,
        cause: editFailureCauseOf(refused!.reason),
        detail: refused!.message,
      }),
    );
    expect(editErrorType(line)).toBe("invalid-arguments");
    expect(line).not.toMatch(/private|old_string": /);
    expect(line.length).toBeGreaterThan(80);
    expect(line).toMatch(/[^.:;, ]\.$/);
  });

  it.each([2, 3])("reads a repeat (%i) as the failure it repeats", (count) => {
    const firstFailure = editErrorLine(notFound);
    expect(
      editErrorLine(
        repeatedEditResult({
          ...base,
          cause: "not-found",
          count,
          firstFailure,
        }),
      ),
    ).toBe(firstFailure);
  });
});

describe("the kind of a failure", () => {
  const base = { tool: "multi_edit", file: "C:\\w\\a.ts" };
  const causes: EditFailureCause[] = [
    "not-found",
    "not-unique",
    "file-changed",
    "file-missing",
    "invalid-arguments",
    "apply-failed",
  ];

  it.each(causes)("is read from an edit's line: %s", (cause) => {
    const line = editErrorLine(
      editFailureResult({ ...base, cause, detail: "why" }),
    );
    expect(editErrorType(line)).toBe(cause);
    expect(isAuditErrorType(cause)).toBe(true);
    const again = repeatedEditResult({
      ...base,
      cause,
      count: 3,
      firstFailure: editFailureResult({ ...base, cause }).split("\n")[0],
    });
    expect(editErrorType(editErrorLine(again))).toBe(cause);
  });

  it("knows every wording of a failed apply", () => {
    for (const more of [
      {},
      { detail: "x", fileState: "partly-changed" as const },
      { notApplied: EditNotAppliedReason.NoEditor },
    ]) {
      const text = editFailureResult({
        ...base,
        cause: "apply-failed",
        ...more,
      });
      expect(editErrorType(editErrorLine(text))).toBe("apply-failed");
    }
    expect(
      editErrorType(
        editErrorLine(editFailureResult({ ...base, cause: "other" })),
      ),
    ).toBeUndefined();
  });

  it("is written with failures only", () => {
    const error = "multi_edit did not change a.ts: the file does not exist.";
    const cases: Partial<ClientOutcomeReport>[] = [
      { result: "errored", error },
      { result: "errored", error: "?" },
      { result: "errored", started: false, error: "Held" },
      { result: "errored", error, errType: "timeout" },
      { result: "errored", error, errType: "made up" as never },
      { result: "done", errType: "timeout" },
      { result: "cancelled", errType: "timeout" },
      {
        result: "errored",
        started: false,
        error,
        undecided: { sessionId: "s1" },
      },
    ];
    cases.forEach((c, i) => {
      if (!c.undecided) decide(`c${i}`);
      report(`c${i}`, c);
    });
    decide("sub", "subagent");
    report("sub", {
      tool: "subagent",
      result: "errored",
      subagent: { status: "failed", calls: 1 },
    });
    expect(outcomes().map((o) => o.errType)).toEqual([
      "file-missing",
      "other",
      "not-started",
      "timeout",
      "file-missing",
      undefined,
      undefined,
      "file-missing",
      "subagent-failed",
    ]);
    expect(
      auditCallDetail(dir, { session: "s1", callId: "c0" })?.outcome?.errType,
    ).toBe("file-missing");
  });
});

describe("stuck detection over reported outcomes", () => {
  const error =
    "multi_edit did not change src/a.ts: the apply step failed. EPERM.";

  it("fires when the same edit fails three times", () => {
    for (const id of ["c1", "c2", "c3"]) {
      decide(id);
      report(id, { result: "errored", error });
    }
    const verdict = detectStuck(auditToSteps(records()));
    expect(verdict.level).toBe("stuck");
    expect(verdict.signals.map((s) => s.kind)).toContain("repeat-error");
  });

  it("sees edits that failed before they were decided", () => {
    decide("c1");
    report("c1", { result: "errored", error });
    for (const id of ["c2", "c3", "c3"]) {
      report(id, {
        result: "errored",
        started: false,
        error,
        undecided: { sessionId: "s1", agent: { id: "main-s1", kind: "main" } },
      });
    }
    expect(outcomes().map((o) => o.undecided)).toEqual([undefined, true, true]);
    expect(callRows(records())).toHaveLength(1);
    expect(detectStuck(auditToSteps(records())).level).toBe("stuck");
  });

  it("takes an undecided outcome only for a failure of a tool the page runs", () => {
    const undecided = { sessionId: "s1" };
    report("c1", { undecided });
    report("c2", { undecided, tool: "read_file", result: "errored" });
    expect(outcomes()).toEqual([]);
    report("c3", {
      undecided,
      tool: "task_list",
      result: "errored",
      started: false,
      errType: "invalid-arguments",
    });
    expect(outcomes()[0]).toMatchObject({
      tool: "task_list",
      ran: false,
      undecided: true,
      errType: "invalid-arguments",
    });
  });
});
