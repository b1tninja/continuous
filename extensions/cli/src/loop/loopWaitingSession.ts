import fs from "fs";

import { type LoopControlResult, setLoopPolicy } from "core/util/loopMode.js";
import {
  goOnWithDefaults,
  rejectReplan,
  replanRejection,
  resumeWithRounds,
} from "core/util/loopWaiting.js";

import { services } from "../services/index.js";
import {
  getSessionLoop,
  updateSessionPlanFile,
  updateSessionTaskPlan,
} from "../session.js";

import {
  cliLoopPolicy,
  commitLoop,
  enterItemMode,
  planFilePath,
  sessionCostMark,
  sessionTokens,
} from "./loopSession.js";

/**
 * What the person does with a loop that waits for them (core/util/
 * loopWaiting.ts), applied to the CLI session: `/loop` and `cn serve`.
 */

/**
 * "Reject the new plan": the plan file and the task list go back to what they
 * were before the re-plan, and the loop runs the next item and stops
 * (rejectReplan). A file that cannot be written leaves the plan waiting.
 */
export function rejectLoopPlan(now = new Date()): LoopControlResult {
  const loop = getSessionLoop();
  const rejection = loop && replanRejection(loop);
  if (!loop || !rejection) {
    return { ok: false, error: "No re-planned plan can be rejected" };
  }
  const { file, plan } = rejection.previous;
  const onDisk = file && planFilePath(file.uri);
  if (file && onDisk) {
    try {
      fs.writeFileSync(onDisk, file.markdown);
    } catch (e) {
      return {
        ok: false,
        error: `The plan file could not be restored (${e instanceof Error ? e.message : String(e)}). Make it writable and reject again, or continue with the new plan, or stop.`,
      };
    }
    updateSessionPlanFile(file.uri);
  }
  updateSessionTaskPlan(plan);
  const result = rejectReplan(loop, { now, sessionTokens: sessionTokens() });
  if (result.ok) {
    enterItemMode();
    commitLoop(result.loop);
  }
  return result;
}

/** "Go on with defaults": core answers what has a default (loopDefaults). */
export function goOnWithLoopDefaults(now = new Date()): LoopControlResult {
  const loop = getSessionLoop();
  if (!loop) return { ok: false, error: "No loop in this session" };
  const result = goOnWithDefaults(loop, now);
  if (result.ok) commitLoop(result.loop);
  return result;
}

/** Resume after a rounds stop, with the limit the person chose. */
export function resumeLoopWithRounds(
  rounds: number,
  now = new Date(),
): LoopControlResult {
  const loop = getSessionLoop();
  if (!loop) return { ok: false, error: "No loop in this session" };
  const result = resumeWithRounds(loop, rounds, {
    now,
    sessionTokens: sessionTokens(),
    costMark: sessionCostMark(),
  });
  // At this process's levels, as any resume (resumeStoppedLoop)
  if (result.ok) {
    commitLoop(
      setLoopPolicy(
        result.loop,
        cliLoopPolicy(services.toolPermissions.getCurrentMode()),
      ),
    );
  }
  return result;
}
