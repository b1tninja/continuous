import type { IDE, LoopState } from "core";
import {
  policyLevelLabel,
  questionsAutoAnswer,
  questionsNeverAsk,
} from "core/tools/permissions/policy";
import { autoAnsweredLine } from "core/util/autoAnswer";
import type { AutoAnsweredDecision } from "core/util/autoAnswerPlan";
import { addAutoDecision } from "core/util/loopMode";
import {
  autoAnswerPlanFile,
  takeEarlyAutoAnswers,
} from "../../util/planDecisions";

function record(
  loop: LoopState,
  source: string,
  answers: AutoAnsweredDecision[],
): LoopState {
  return answers.reduce(
    (l, a) =>
      addAutoDecision(l, {
        kind: "question",
        source,
        text: autoAnsweredLine(a.question, a.answer),
        basis: a.basis,
        ...(a.type && { type: a.type }),
      }),
    loop,
  );
}

/**
 * Questions is Automatic, Permissive or Delegate: the plan's open
 * decisions are answered from its own options and recorded on the loop as
 * the system's, with the rule that chose each, so nothing waits for the
 * person. Those answered when the plan was presented are recorded too.
 */
export async function autoAnswerPlanDecisions(
  loop: LoopState,
  planFile: string | undefined,
  ide: Pick<IDE, "readFile" | "writeFile">,
): Promise<LoopState> {
  if (!planFile) return loop;
  let next = loop;
  try {
    const early = await takeEarlyAutoAnswers(ide, planFile);
    if (early) next = record(next, early.source, early.answers);
    if (!loop.policy || !questionsAutoAnswer(loop.policy.questions)) {
      return next;
    }
    const source = `Questions: ${policyLevelLabel("questions", loop.policy.questions)}`;
    const answers = await autoAnswerPlanFile(
      ide,
      planFile,
      questionsNeverAsk(loop.policy.questions),
    );
    return record(next, source, answers);
  } catch (e) {
    console.warn("Could not answer the plan's decisions", e);
    return next;
  }
}
