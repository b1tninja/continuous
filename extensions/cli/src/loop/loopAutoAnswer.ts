import fs from "fs";
import path from "path";

import type { LoopState } from "core/index.js";
import {
  policyLevelLabel,
  questionsAutoAnswer,
  questionsNeverAsk,
} from "core/tools/permissions/policy.js";
import { autoAnsweredLine } from "core/util/autoAnswer.js";
import {
  autoAnswerPlanText,
  stillAnswered,
  type AutoAnsweredDecision,
} from "core/util/autoAnswerPlan.js";
import { addAutoDecision } from "core/util/loopMode.js";

import { reloadPlanFile } from "../util/planFileReload.js";

const MAX_EARLY_PLANS = 20;
const early = new Map<
  string,
  { source: string; answers: AutoAnsweredDecision[] }
>();

/**
 * At Delegate PresentPlan answers a plan's decisions before a loop starts on
 * it. They are kept in memory for that loop's record, as the IDE keeps them.
 */
export function keepEarlyAutoAnswers(
  file: string,
  source: string,
  answers: AutoAnsweredDecision[],
): void {
  const key = path.resolve(file);
  early.delete(key);
  if (answers.length === 0) return;
  early.set(key, { source, answers });
  if (early.size > MAX_EARLY_PLANS) early.delete(early.keys().next().value!);
}

function record(
  loop: LoopState,
  source: string,
  answers: AutoAnsweredDecision[],
): LoopState {
  return answers.reduce(
    (l, a) =>
      addAutoDecision(l, {
        kind: "question" as const,
        source,
        text: autoAnsweredLine(a.question, a.answer),
        basis: a.basis,
        ...(a.type && { type: a.type }),
      }),
    loop,
  );
}

/** Records, once, the early answers the plan file still holds. */
function recordEarly(loop: LoopState, file: string): LoopState {
  const key = path.resolve(file);
  const kept = early.get(key);
  if (!kept) return loop;
  early.delete(key);
  try {
    const text = fs.readFileSync(file, "utf8");
    return record(loop, kept.source, stillAnswered(kept.answers, text));
  } catch {
    return loop;
  }
}

/**
 * Questions is Automatic, Permissive or Delegate: the plan file's open
 * decisions are answered from the plan's own options (core/util/autoAnswer.ts)
 * and recorded on the loop as the system's. Shared by the terminal loop and
 * `continuous serve`, which both go through here.
 */
export function autoAnswerOpenDecisions(
  given: LoopState,
  file: string | undefined,
): LoopState {
  const loop = file ? recordEarly(given, file) : given;
  if (!file || !loop.policy || !questionsAutoAnswer(loop.policy.questions)) {
    return loop;
  }
  try {
    const result = autoAnswerPlanText(
      fs.readFileSync(file, "utf8"),
      questionsNeverAsk(loop.policy.questions),
    );
    if (!result.ok || result.answers.length === 0) return loop;
    fs.writeFileSync(file, result.text);
    reloadPlanFile(file);
    const source = `Questions: ${policyLevelLabel("questions", loop.policy.questions)}`;
    return record(loop, source, result.answers);
  } catch {
    return loop;
  }
}
