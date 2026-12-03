import { describe, expect, it } from "vitest";

import {
  collectPlanChecks,
  decideCheckGate,
  formatPlanChecks,
  maskCheckCommand,
} from "./planChecks.js";

const env = {
  home: "/home/alexander",
  user: "alexander",
  platform: "posix",
} as const;

describe("collectPlanChecks", () => {
  it("lists only to-dos with a check, with their step numbers", () => {
    const got = collectPlanChecks([
      { text: "a" },
      { text: "b", check: " npm test " },
      { text: "c", check: "" },
      { text: "d", check: "make lint" },
    ]);
    expect(got).toEqual([
      { step: 2, text: "b", command: "npm test" },
      { step: 4, text: "d", command: "make lint" },
    ]);
  });
});

describe("maskCheckCommand", () => {
  it("masks the home folder and secrets, on one line", () => {
    const line = maskCheckCommand(
      "cd /home/alexander/src && curl -H 'Authorization: Bearer sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789ABCD'\nnpm test",
      env,
    );
    expect(line).not.toContain("/home/alexander");
    expect(line).toContain("~/src");
    expect(line).not.toContain("abcdefghijklmnopqrstuvwxyz0123456789");
    expect(line).not.toContain("\n");
  });

  it("removes hidden characters and cuts a long command with a note", () => {
    expect(maskCheckCommand("npm‮ test", env)).toBe("npm test");
    const long = maskCheckCommand(`echo ${"x".repeat(500)}`, env);
    expect(long.length).toBeLessThan(260);
    expect(long).toMatch(/more characters\)$/);
  });
});

describe("formatPlanChecks", () => {
  it("prints nothing without checks and one line per check otherwise", () => {
    expect(formatPlanChecks([], env)).toEqual([]);
    const lines = formatPlanChecks(
      [{ step: 3, text: "t", command: "npm test" }],
      env,
    );
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("1 check.");
    expect(lines[1]).toBe("  step 3: npm test");
  });
});

describe("decideCheckGate", () => {
  const base = { checks: 2, trusted: false, yes: false };
  it("asks only when there are checks in an untrusted folder", () => {
    expect(decideCheckGate({ ...base, checks: 0 })).toEqual({ proceed: true });
    expect(decideCheckGate({ ...base, trusted: true })).toEqual({
      proceed: true,
    });
    expect(decideCheckGate({ ...base, yes: true })).toEqual({ proceed: true });
    expect(decideCheckGate(base)).toEqual({
      proceed: false,
      reason: "needs-confirmation",
    });
  });
  it("needs the typed word, not any yes", () => {
    expect(decideCheckGate({ ...base, answer: "run" })).toEqual({
      proceed: true,
    });
    expect(decideCheckGate({ ...base, answer: " RUN " })).toEqual({
      proceed: true,
    });
    for (const answer of ["y", "yes", "", "no"]) {
      expect(decideCheckGate({ ...base, answer })).toEqual({
        proceed: false,
        reason: "declined",
      });
    }
  });
});
