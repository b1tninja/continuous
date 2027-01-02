import type {
  LoopAutoDecision,
  LoopQuestion,
  LoopState,
  QuestionType,
} from "../index.js";
import { QUESTION_TYPES } from "../tools/permissions/policy.js";
import { autoAnsweredLine, type AutoAnswer } from "./autoAnswer.js";

/**
 * The questions a loop answered for the person, put in order for review:
 * those where a wrong answer costs most come first, each with the rule that
 * chose its answer. Both hosts show this (plans/research/loop-sota-2027-01-01.md).
 */

/**
 * The consequence axis of plans/policy-areas.md, the costliest first. The
 * agent labels the type, so an unlabelled question is not known to be cheap.
 */
export const CONSEQUENTIAL_TYPES: readonly QuestionType[] = [
  "access",
  "irreversible",
  "security",
  "cost",
];

/** `{ type }` for a known question type, to spread into a record. */
export function typeField(type: unknown): { type?: QuestionType } {
  return (QUESTION_TYPES as readonly unknown[]).includes(type)
    ? { type: type as QuestionType }
    : {};
}

export function isConsequential(d: Pick<LoopAutoDecision, "kind" | "type">) {
  return (
    d.kind === "question" && !!d.type && CONSEQUENTIAL_TYPES.includes(d.type)
  );
}

/**
 * The newest `max` decisions. Consequential questions are dropped last, so
 * many small ones cannot push them out of the record.
 */
export function keepAutoDecisions(
  decisions: LoopAutoDecision[],
  max: number,
): LoopAutoDecision[] {
  let extra = decisions.length - max;
  if (extra <= 0) return decisions;
  const kept = decisions.filter((d) => {
    if (extra > 0 && !isConsequential(d)) {
      extra--;
      return false;
    }
    return true;
  });
  return kept.slice(-max);
}

export interface ReviewedAnswer {
  /** "<question> -> <answer>" */
  text: string;
  type?: QuestionType;
  consequential: boolean;
  /** "irreversible · first option · Questions: Delegate" */
  how: string;
}

const BASIS_WORDS: Record<AutoAnswer["basis"], string> = {
  recommended: "recommended option",
  pick: "agent's pick",
  first: "first option",
  none: "no option, left to the agent",
};

function howChosen(d: LoopAutoDecision): string | undefined {
  if (d.type === "access" && d.basis === "none") return "went on without it";
  return d.basis ? BASIS_WORDS[d.basis] : undefined;
}

/** Types of answers recorded before the record kept them. */
interface Recorded {
  autoDecisions?: LoopAutoDecision[];
  questions?: LoopQuestion[];
}

function earlierTypes(loop: Recorded) {
  const types = new Map<string, QuestionType>();
  for (const q of loop.questions ?? []) {
    if (q.autoAnswer && q.type) {
      types.set(autoAnsweredLine(q.question, q.autoAnswer.text), q.type);
    }
  }
  return types;
}

const rank = (d: LoopAutoDecision) =>
  isConsequential(d)
    ? CONSEQUENTIAL_TYPES.indexOf(d.type!)
    : CONSEQUENTIAL_TYPES.length + (d.basis === "first" ? 0 : 1);

/**
 * Every question answered for the person: consequential ones first, then
 * those that took the first option, then the rest, each group in the order
 * they were answered.
 */
export function reviewAutoAnswers(loop: Recorded): ReviewedAnswer[] {
  const answered = (loop.autoDecisions ?? []).filter(
    (d) => d.kind === "question",
  );
  if (answered.length === 0) return [];
  const earlier = answered.some((d) => !d.type)
    ? earlierTypes(loop)
    : undefined;
  return answered
    .map((d) => (d.type ? d : { ...d, ...typeField(earlier?.get(d.text)) }))
    .sort((a, b) => rank(a) - rank(b))
    .map((d) => ({
      text: d.text.replace(/^Auto-answered: /, ""),
      ...(d.type && { type: d.type }),
      consequential: isConsequential(d),
      how: [d.type, howChosen(d), d.source].filter(Boolean).join(" · "),
    }));
}

/** "Check 2 important questions answered for you" */
export function reviewHeading(count: number): string {
  return `Review ${count} high-stakes question${count === 1 ? "" : "s"} answered for you`;
}

/**
 * What a stopped loop puts in front of the person: the consequential
 * questions answered for them. Nothing while the loop runs.
 */
export function answersToCheck(
  loop: Recorded & { status: LoopState["status"] },
): ReviewedAnswer[] {
  if (loop.status !== "stopped") return [];
  return reviewAutoAnswers(loop).filter((a) => a.consequential);
}
