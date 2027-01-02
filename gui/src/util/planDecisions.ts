import type { IDE } from "core";
import {
  answeredDecisions,
  parsePlanFile,
  serializePlanFile,
  type PlanDecision,
} from "core/util/planFile";
import {
  autoAnswerPlanText,
  stillAnswered,
  type AutoAnsweredDecision,
} from "core/util/autoAnswerPlan";
import { buildTaskPlan } from "core/util/taskPlan";

/**
 * Records the person's answer to one of a plan's decisions in the plan file:
 * the file is read back (the person may have edited it meanwhile), the answer
 * is merged into its Decisions section by question text, and the file is
 * written again with its title, body and to-dos as parsed. Returns the file's
 * decisions with the answer in place.
 */
export async function recordPlanAnswer(
  ide: Pick<IDE, "readFile" | "writeFile">,
  fileUri: string,
  question: string,
  answer: string,
): Promise<PlanDecision[]> {
  const doc = parsePlanFile(await ide.readFile(fileUri));
  const decisions = answeredDecisions(doc.decisions, [
    { question, answer: answer.trim() },
  ]);
  // Nothing to record: an empty answer, or a question the file no longer has
  if (decisions.every((d, i) => d.answer === doc.decisions[i].answer)) {
    return doc.decisions;
  }
  // The parsed to-dos may lack ids; buildTaskPlan gives them the file's form.
  const built = buildTaskPlan(doc.items, { reset: true, updatedBy: "user" });
  if (!built.ok) {
    throw new Error(`The plan file's to-dos could not be read: ${built.error}`);
  }
  await ide.writeFile(
    fileUri,
    serializePlanFile({
      title: doc.title,
      body: doc.body,
      items: built.plan.items,
      decisions,
    }),
  );
  return decisions;
}

/**
 * Questions is permissive: the plan file's open decisions are answered from
 * what the plan offered (core/util/autoAnswer.ts) and written back, so the
 * to-dos that wait on them can start. Returns the answers given, for the
 * loop's record.
 */
export async function autoAnswerPlanFile(
  ide: Pick<IDE, "readFile" | "writeFile">,
  fileUri: string,
  /** Questions is Delegate: see autoAnswerDecisions on `access` */
  nobodyIsAsked = false,
): Promise<AutoAnsweredDecision[]> {
  const result = autoAnswerPlanText(await ide.readFile(fileUri), nobodyIsAsked);
  if (!result.ok) throw new Error(result.error);
  if (result.answers.length > 0) await ide.writeFile(fileUri, result.text);
  return result.answers;
}

/** Answers given to a plan before a loop read it, and the setting behind them. */
export interface EarlyAutoAnswers {
  source: string;
  answers: AutoAnsweredDecision[];
}

const MAX_EARLY_PLANS = 20;
const early = new Map<string, EarlyAutoAnswers>();

/**
 * At Delegate a plan's decisions are answered as soon as it is presented,
 * before a loop starts on it or accepts it. They are kept here, in memory,
 * for that loop's record. `fresh`: the file was just written anew.
 */
export function keepEarlyAutoAnswers(
  fileUri: string,
  source: string,
  answers: AutoAnsweredDecision[],
  fresh = false,
): void {
  const before = fresh ? [] : (early.get(fileUri)?.answers ?? []);
  early.delete(fileUri);
  if (before.length + answers.length === 0) return;
  early.set(fileUri, { source, answers: [...before, ...answers] });
  if (early.size > MAX_EARLY_PLANS) {
    early.delete(early.keys().next().value!);
  }
}

/** Hands over, once, the early answers the plan file still holds. */
export async function takeEarlyAutoAnswers(
  ide: Pick<IDE, "readFile">,
  fileUri: string,
): Promise<EarlyAutoAnswers | undefined> {
  const kept = early.get(fileUri);
  if (!kept) return undefined;
  early.delete(fileUri);
  const answers = stillAnswered(kept.answers, await ide.readFile(fileUri));
  return answers.length ? { source: kept.source, answers } : undefined;
}
