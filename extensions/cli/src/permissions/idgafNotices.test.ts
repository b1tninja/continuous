import fs from "node:fs";
import path from "node:path";

import type { Session } from "core/index.js";
import {
  DEFAULT_POLICY_LEVELS,
  POLICY_PRESETS,
} from "core/tools/permissions/policy.js";
import { builtinForPreset } from "core/tools/permissions/safetyDegrees.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const audit = vi.hoisted(() => ({ settings: [] as Record<string, unknown>[] }));
vi.mock("core/tools/permissions/audit/global.js", () => ({
  getAuditTrail: () => ({
    enabled: true,
    setting: (s: Record<string, unknown>) => {
      audit.settings.push(s);
      return true;
    },
  }),
}));

import { env } from "../env.js";
import { loadSession, loadSessionById } from "../session.js";
import { resetUserNotices, setUserNoticeSink } from "../util/userNotice.js";

import {
  announceIdgaf,
  auditEnvLoosening,
  noteResumedSession,
  rememberIdgafFlag,
  rememberLevelsInForce,
  resetIdgafNotices,
  RESUMED_WITHOUT_IDGAF_NOTICE,
} from "./idgafNotices.js";

// The IDGAF preset: its levels, and every safety check off
const IDGAF = builtinForPreset("idgaf");
const LEVELS = POLICY_PRESETS.idgaf.levels;

let notices: string[];

beforeEach(() => {
  notices = [];
  audit.settings = [];
  resetUserNotices();
  resetIdgafNotices();
  setUserNoticeSink((text) => notices.push(text));
});

afterEach(() => {
  resetUserNotices();
  resetIdgafNotices();
});

const session = (over: Partial<Session> = {}): Session => ({
  sessionId: "s-1",
  title: "t",
  workspaceDirectory: "/w",
  history: [],
  ...over,
});

describe("the IDGAF start line (D-001, D-002)", () => {
  it("is said once per session, never asked, and names what stops nothing", () => {
    const s = session();
    announceIdgaf(LEVELS, IDGAF, s);
    announceIdgaf(LEVELS, IDGAF, s);
    announceIdgaf(LEVELS, IDGAF, s);
    expect(notices).toHaveLength(1);
    expect(notices[0]).toBe(
      "IDGAF is on: no safety check is on, so rules, protected files and locks stop nothing. Tools you switched off stay off. Turn a check back on in Settings.",
    );
  });

  it("says nothing below the IDGAF level while any check is on", () => {
    announceIdgaf(DEFAULT_POLICY_LEVELS, undefined, session());
    announceIdgaf(DEFAULT_POLICY_LEVELS, {}, session());
    announceIdgaf(
      DEFAULT_POLICY_LEVELS,
      { ...IDGAF, "protect-secrets": true },
      session(),
    );
    expect(notices).toEqual([]);
    expect(audit.settings).toEqual([]);
  });

  it("the IDGAF level with a check on: rules are not read, the checks still apply", () => {
    const s = session();
    announceIdgaf(
      { ...DEFAULT_POLICY_LEVELS, tools: "idgaf" },
      { ...IDGAF, "protect-secrets": true },
      s,
    );
    expect(notices).toEqual([
      "IDGAF is on for Tool use: your deny, ask and floor rules are not read there. Every safety check that is on still applies, and tools you switched off stay off.",
    ]);
    expect(s.idgafAreas).toEqual(["tools"]);
    expect(audit.settings).toEqual([
      expect.objectContaining({ name: "tools", to: "rules not read" }),
    ]);
  });

  it("Web alone at the IDGAF level, with the checks on, still marks the session", () => {
    const s = session();
    announceIdgaf(
      { ...DEFAULT_POLICY_LEVELS, web: "idgaf" },
      { ...IDGAF, "protect-secrets": true },
      s,
    );
    expect(notices[0]).toMatch(/^IDGAF is on for Web: /);
    expect(s.idgafAreas).toEqual(["web"]);
    expect(audit.settings).toEqual([
      expect.objectContaining({ name: "web", to: "rules not read" }),
    ]);
  });

  it("no check on below the IDGAF level is said as that, not as IDGAF", () => {
    announceIdgaf(DEFAULT_POLICY_LEVELS, IDGAF, session());
    expect(notices[0]).toMatch(/^No safety check is on: /);
  });

  it("names the flag that turned it on", () => {
    rememberIdgafFlag("--auto");
    announceIdgaf(LEVELS, IDGAF, session());
    expect(notices[0]).toMatch(/^IDGAF is on \(--auto\): /);
  });

  it("marks the session so a later --resume can say it was not restored", () => {
    const s = session();
    announceIdgaf(LEVELS, IDGAF, s);
    expect(s.idgafAreas).toEqual([
      "context",
      "tools",
      "edits",
      "plan",
      "questions",
    ]);
  });

  it("writes one idgaf-session audit record", () => {
    rememberIdgafFlag("--policy idgaf");
    announceIdgaf(LEVELS, IDGAF, session());
    announceIdgaf(LEVELS, IDGAF, session());
    expect(audit.settings).toEqual([
      expect.objectContaining({
        kind: "idgaf-session",
        op: "set",
        source: "flag",
        confirmed: "flag",
        to: "no checks on",
        loosens: true,
        session: "s-1",
      }),
    ]);
  });
});

describe("B21: a loosening from the environment is audited apart", () => {
  it("writes an env-loosening record, not an idgaf-session one", () => {
    auditEnvLoosening("CONTINUOUS_HEADLESS_LEGACY_ALLOW", "1");
    expect(audit.settings).toEqual([
      expect.objectContaining({
        kind: "env-loosening",
        source: "env",
        name: "CONTINUOUS_HEADLESS_LEGACY_ALLOW",
        to: "1",
        loosens: true,
      }),
    ]);
  });
});

describe("--resume of a session that ran at IDGAF (ID 5)", () => {
  it("drops the saved areas and says so in one line", () => {
    const s = session({ idgafAreas: ["tools", "edits"] });
    noteResumedSession(s);
    noteResumedSession(session({ idgafAreas: ["tools"] }));
    expect(s.idgafAreas).toBeUndefined();
    expect(notices).toEqual([RESUMED_WITHOUT_IDGAF_NOTICE]);
  });

  it("says nothing for a session that never ran at IDGAF", () => {
    noteResumedSession(session());
    expect(notices).toEqual([]);
  });

  it("says nothing when a flag of this run turned IDGAF on again", () => {
    rememberIdgafFlag("--policy idgaf");
    const s = session({ idgafAreas: ["tools"] });
    noteResumedSession(s);
    expect(notices).toEqual([]);
    expect(s.idgafAreas).toBeUndefined();
  });

  it("says nothing when this run's saved levels are themselves IDGAF", () => {
    const s = session({ idgafAreas: ["tools"] });
    noteResumedSession(s, {
      levels: { ...DEFAULT_POLICY_LEVELS, tools: "idgaf" },
      builtin: { ...IDGAF, "protect-secrets": true },
    });
    expect(notices).toEqual([]);
    expect(s.idgafAreas).toBeUndefined();
  });

  it("says nothing when this run has no safety check on", () => {
    const s = session({ idgafAreas: ["tools"] });
    noteResumedSession(s, { levels: DEFAULT_POLICY_LEVELS, builtin: IDGAF });
    expect(notices).toEqual([]);
    expect(s.idgafAreas).toBeUndefined();
  });

  it("says the line at the default levels with the checks on", () => {
    const s = session({ idgafAreas: ["tools"] });
    noteResumedSession(s, {
      levels: DEFAULT_POLICY_LEVELS,
      builtin: undefined,
    });
    expect(notices).toEqual([RESUMED_WITHOUT_IDGAF_NOTICE]);
    expect(s.idgafAreas).toBeUndefined();
  });

  it("reads the levels in force from what the flag processor registered", () => {
    rememberLevelsInForce(() => ({ levels: LEVELS, builtin: IDGAF }));
    noteResumedSession(session({ idgafAreas: ["tools"] }));
    expect(notices).toEqual([]);
    rememberLevelsInForce(() => ({
      levels: DEFAULT_POLICY_LEVELS,
      builtin: undefined,
    }));
    noteResumedSession(session({ idgafAreas: ["tools"] }));
    expect(notices).toEqual([RESUMED_WITHOUT_IDGAF_NOTICE]);
  });

  describe("through session.ts", () => {
    const dir = path.join(env.continueHome, "sessions");
    const savedTestFlag = process.env.CONTINUE_CLI_TEST;

    beforeEach(() => {
      delete process.env.CONTINUE_CLI_TEST;
      fs.rmSync(dir, { recursive: true, force: true });
      fs.mkdirSync(dir, { recursive: true });
      const saved: Session = {
        sessionId: "ran-at-idgaf",
        title: "Unattended",
        workspaceDirectory: "/work/project",
        history: [
          { message: { role: "user", content: "hi" }, contextItems: [] },
        ],
        idgafAreas: ["context", "tools", "edits", "plan", "questions"],
      };
      fs.writeFileSync(
        path.join(dir, "ran-at-idgaf.json"),
        JSON.stringify(saved),
      );
    });

    afterEach(() => {
      fs.rmSync(dir, { recursive: true, force: true });
      if (savedTestFlag !== undefined) {
        process.env.CONTINUE_CLI_TEST = savedTestFlag;
      }
    });

    it("--resume starts at the configured levels and prints the line once", () => {
      const resumed = loadSession({ cwd: "/work/project" });
      expect(resumed?.sessionId).toBe("ran-at-idgaf");
      expect(resumed?.idgafAreas).toBeUndefined();
      // The TUI may load it again while it starts: still one line
      loadSession({ cwd: "/work/project" });
      expect(notices).toEqual([RESUMED_WITHOUT_IDGAF_NOTICE]);
    });

    it("a session loaded by id for another purpose says nothing", () => {
      expect(loadSessionById("ran-at-idgaf")?.idgafAreas).toHaveLength(5);
      expect(notices).toEqual([]);
    });
  });
});
