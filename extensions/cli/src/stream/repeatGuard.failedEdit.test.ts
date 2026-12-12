import { repeatAdvice } from "core/util/repeatAdvice.js";
import { beforeEach, describe, expect, it } from "vitest";

import {
  checkRepeatedCall,
  recordRepeatOutcome,
  repeatedEditRefusal,
  resetRepeatGuard,
  startRepeatRound,
} from "./repeatGuard.js";

type Call = { name: string; arguments: Record<string, unknown> };

const edit: Call = {
  name: "Edit",
  arguments: { file_path: "a.ts", old_string: "a = 1", new_string: "a = 2" },
};
const read: Call = { name: "Read", arguments: { filepath: "a.ts" } };
const bash: Call = { name: "Bash", arguments: { command: "npm run fix" } };

/** One round; each call that runs ends with `result` (errored when given). */
function round(calls: Call[], result?: string) {
  startRepeatRound();
  const verdicts = calls.map((c) => checkRepeatedCall(c));
  calls.forEach((c, i) => {
    if (!verdicts[i].refusal) {
      recordRepeatOutcome(c, result !== undefined, result);
    }
  });
  return verdicts;
}

describe("a failed file edit sent again", () => {
  beforeEach(() => resetRepeatGuard());

  it("is refused at the 2nd identical call, not the 3rd", () => {
    expect(
      round([edit], "old_string was not found")[0].refusal,
    ).toBeUndefined();
    const second = round([edit])[0];
    expect(second.refusal).toBe(repeatedEditRefusal("Edit", 2));
    expect(second.refusal).toContain(
      "Edit was not run: it is identical to the Edit call just before it, which failed",
    );
    expect(second.endTurn).toBe(false);
  });

  it("says stop at the 3rd", () => {
    round([edit], "not found");
    round([edit]);
    expect(round([edit])[0].refusal).toContain(
      "this is the 3rd identical Edit call in a row",
    );
  });

  it("a Read in between is no change: still refused", () => {
    round([edit], "not found");
    round([read]);
    expect(round([edit])[0].refusal).toContain("identical to the Edit call");
  });

  it("a command in between may have changed the file: runs", () => {
    round([edit], "not found");
    round([bash]);
    expect(round([edit])[0].refusal).toBeUndefined();
  });

  it("'read the file first' is cured by the Read that follows: runs", () => {
    round([edit], "You must use the Read tool to read a.ts before editing it.");
    round([read]);
    expect(round([edit])[0].refusal).toBeUndefined();
  });

  it("a succeeded edit is not a failure to repeat", () => {
    round([edit]);
    expect(round([edit])[0].refusal).toBeUndefined();
  });

  it("the refusal never advises the same call again", () => {
    for (const tool of ["Edit", "MultiEdit", "Write"]) {
      for (const n of [2, 3]) {
        expect(repeatAdvice(repeatedEditRefusal(tool, n))).toEqual([]);
      }
    }
  });
});
