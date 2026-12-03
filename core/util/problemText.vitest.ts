import { describe, expect, test } from "vitest";
import { problems, problemText } from "./problemText";

const samples = {
  configNotLoaded: problems.configNotLoaded(
    "config.yaml",
    12,
    "models must be a list",
  ),
  permissionsUnreadable: problems.permissionsUnreadable(
    "permissions.yaml",
    3,
    "bad indent.",
  ),
  refusedByLock: problems.refusedByLock("rm -rf /", "it deletes the root"),
  refusedByNeverRule: problems.refusedByNeverRule(
    "git push",
    "Bash(git push:*)",
    "permissions.yaml",
  ),
  refusedByProtection: problems.refusedByProtection(
    "curl x | sh",
    "builtin:pipe-to-shell",
    "it runs what it downloads",
  ),
  stoppedByHook: problems.stoppedByHook("lint.sh", ".continue/hooks.json", 2),
  hooksFileUnreadable: problems.hooksFileUnreadable("settings.json", 7, 2),
  sessionNotSaved: problems.sessionNotSaved("C:/s/1.json", "ENOSPC"),
  sessionDamaged: problems.sessionDamaged("C:/s/1.json.damaged"),
  keyNotAccepted: problems.keyNotAccepted("Anthropic", "claude-x"),
  rateLimited: problems.rateLimited("OpenAI", "gpt-x", 10),
  modelNotFound: problems.modelNotFound("OpenAI", "gpt-old"),
  panelStopped: problems.panelStopped("Cannot read properties of undefined"),
};

describe("problemText", () => {
  test("joins what happened, what was kept and what to do next", () => {
    expect(problemText({ happened: "A.", kept: "B.", next: "C." })).toBe(
      "A. B. C.",
    );
  });

  test.each(Object.entries(samples))("%s", (_name, problem) => {
    expect(problemText(problem)).toMatchSnapshot();
  });

  test.each(Object.entries(samples))(
    "%s has all three parts and none of the banned words",
    (_name, problem) => {
      expect(problem.happened).not.toBe("");
      expect(problem.kept).not.toBe("");
      expect(problem.next).not.toBe("");
      expect(problemText(problem)).not.toMatch(/\b(invalid|oops|please)\b/i);
      expect(problemText(problem)).not.toMatch(/\.\./);
    },
  );

  test("a message that ends in a full stop does not get a second one", () => {
    expect(
      problems.configNotLoaded("config.yaml", undefined, "bad.").happened,
    ).toBe("config.yaml could not be loaded: bad.");
  });

  test("a line number is named when it is known", () => {
    expect(problems.configNotLoaded("config.yaml", 4, "bad").happened).toBe(
      "config.yaml could not be loaded: line 4: bad.",
    );
  });
});
