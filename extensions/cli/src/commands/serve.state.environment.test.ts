import type { EnvironmentSnapshot } from "core/util/environmentPrompt.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Built at run time so no scanner reads a credential shape in this file.
const CANARY = ["ghp", "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8"].join("_");
const CANARY_HOME = "/home/canaryhome-zq";

const fake = vi.hoisted(() => ({
  session: undefined as any,
  gather: undefined as any,
  base: undefined as any,
}));

vi.mock("../services/index.js", () => ({
  services: {
    toolPermissions: {
      getState: vi.fn(() => ({ currentMode: "normal" })),
      isHeadless: vi.fn(() => true),
    },
    chatHistory: { isReady: () => true, getHistory: () => [] },
  },
}));

vi.mock("../session.js", () => ({
  updateSessionHistory: vi.fn(),
  trackSessionUsage: vi.fn(),
  getSessionLoop: vi.fn(() => undefined),
  getCurrentSession: () => {
    if (!fake.session) throw new Error("no session");
    return fake.session;
  },
  getCompleteStateSnapshot: (session: any, isProcessing: boolean) => ({
    session,
    isProcessing,
  }),
}));

vi.mock("../util/logger.js", () => ({
  logger: { info: vi.fn(), debug: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

// The real gatherer reads this folder's git: count the calls, and let a test
// hold the gather open
vi.mock("core/util/environmentSnapshot.js", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("core/util/environmentSnapshot.js")>();
  fake.base = vi.fn(real.baseSnapshot);
  fake.gather = vi.fn();
  return {
    ...real,
    baseSnapshot: fake.base,
    gatherSessionEnvironment: fake.gather,
  };
});

import {
  ensureSessionEnvironment,
  environmentReport,
  resetEnvironmentContextBlock,
  setEnvironmentDetail,
} from "../environmentContext.js";
import { scenarioSnapshot } from "../stream/segmentScenarios.js";

import type { ServerState } from "./serve.helpers.js";
import { getServeStateSnapshot } from "./serve.messages.js";

const SNAPSHOT = scenarioSnapshot("2026-11-12");

const sessionWith = (
  snapshot: EnvironmentSnapshot | undefined,
  detail: "minimal" | "standard" | "full" = "standard",
) => ({
  sessionId: "s1",
  history: [],
  ...(snapshot ? { environment: { snapshot, detail } } : {}),
});

const state = () =>
  ({
    session: { sessionId: "s1", history: [] },
    isProcessing: false,
    pendingPermission: null,
  }) as unknown as ServerState;

beforeEach(() => {
  resetEnvironmentContextBlock();
  fake.session = undefined;
  fake.gather.mockReset();
  fake.base.mockClear();
});

afterEach(() => {
  resetEnvironmentContextBlock();
  vi.unstubAllEnvs();
});

describe("GET /state reports the environment disclosure (ENV31)", () => {
  it("carries the session's texts, field report and hashes", () => {
    fake.session = sessionWith(SNAPSHOT);
    const d = environmentReport(fake.session.environment);
    const { environment } = getServeStateSnapshot(state());
    expect(environment.fields).toEqual(d.fieldReport);
    expect(environment.fields?.length).toBeGreaterThan(0);
    expect(environment).toMatchObject({
      disclosure: { mode: "renderer", level: "standard", source: "default" },
      surface: "cli",
      detail: "standard",
      gathered: true,
      systemLine: d.systemLine,
      toolSentence: d.toolSentence,
      firstMessageBlock: d.firstMessageBlock,
      hash: d.hash,
      sessionHash: d.sessionHash,
      withheld: d.withheld,
    });
    // The facts a client shows: the platform, the shell and the folder
    expect(environment.systemLine).toContain("linux");
    expect(environment.toolSentence).toContain("bash");
    expect(environment.firstMessageBlock).toContain("~/project");
    // A saved snapshot is reused: nothing was read from this machine
    expect(fake.gather).not.toHaveBeenCalled();
    expect(fake.base).not.toHaveBeenCalled();
  });

  it("uses the level the session was started at, not the one set now", () => {
    fake.session = sessionWith(SNAPSHOT, "minimal");
    setEnvironmentDetail("full");
    const { environment } = getServeStateSnapshot(state());
    expect(environment.detail).toBe("minimal");
    expect(environment.disclosure.level).toBe("full");
    expect(environment.hash).toBe(
      environmentReport(fake.session.environment).hash,
    );
  });

  it("with the disclosure off, says so and gathers nothing", () => {
    vi.stubEnv("CONTINUOUS_ENV_DISCLOSURE", "legacy");
    fake.session = sessionWith(SNAPSHOT);
    const { environment } = getServeStateSnapshot(state());
    // The supervisor mask reads `NAME=value` in the source as an assignment
    // and hides the value; the variable's name, the mode and the level stay
    expect(Object.keys(environment)).toEqual(["disclosure"]);
    expect(environment.disclosure).toMatchObject({
      mode: "legacy",
      level: "off",
    });
    expect(environment.disclosure.source).toContain(
      "CONTINUOUS_ENV_DISCLOSURE=",
    );
    expect(fake.gather).not.toHaveBeenCalled();
    expect(fake.base).not.toHaveBeenCalled();
  });

  it("masks the home folder and a credential in the remote or the branch", () => {
    fake.session = sessionWith(
      {
        ...SNAPSHOT,
        workspace: {
          home: CANARY_HOME,
          user: "canaryhome-zq",
          cwd: `${CANARY_HOME}/project`,
        },
        git: {
          isRepo: true,
          branch: `wip-${CANARY}`,
          statusZ: "",
          remoteUrl: `https://alice:${CANARY}@github.com/acme/widgets.git`,
        },
      },
      "full",
    );
    const snapshot = getServeStateSnapshot(state());
    const json = JSON.stringify(snapshot);
    expect(snapshot.environment.firstMessageBlock).toMatch(
      /Working folder: .*project/,
    );
    expect(snapshot.environment.firstMessageBlock).toContain("acme/widgets");
    expect(json).not.toContain(CANARY);
    expect(json).not.toContain(CANARY_HOME);
    expect(json).not.toContain("canaryhome-zq");
  });

  it("before the gather has finished, answers without git and says so", async () => {
    fake.session = sessionWith(undefined);
    let finish: (s: EnvironmentSnapshot) => void = () => {};
    fake.gather.mockReturnValue(
      new Promise<EnvironmentSnapshot>((resolve) => (finish = resolve)),
    );

    // Nobody has asked for the gather yet: /state does not start it
    const first = getServeStateSnapshot(state()).environment;
    expect(fake.gather).not.toHaveBeenCalled();
    expect(first.gathered).toBe(false);
    expect(first.systemLine).toBeTruthy();
    expect(first.firstMessageBlock).not.toContain("Git branch");

    // The first request's gather is running: /state still does not wait
    const gathering = ensureSessionEnvironment();
    expect(fake.gather).toHaveBeenCalledTimes(1);
    expect(getServeStateSnapshot(state()).environment.gathered).toBe(false);
    expect(fake.gather).toHaveBeenCalledTimes(1);

    finish(SNAPSHOT);
    await gathering;
    const after = getServeStateSnapshot(state()).environment;
    expect(after.gathered).toBe(true);
    expect(after.firstMessageBlock).toContain("main");
    expect(after.firstMessageBlock).toContain("~/project");
    expect(fake.gather).toHaveBeenCalledTimes(1);
  });
});
