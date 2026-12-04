import { type AutoAnswer, basisLabel } from "../../../util/autoAnswer";

import type { AuditTrail } from "./trail";

/**
 * A question the system answered for the person, where Questions is Delegate:
 * one `decision` line, `by: system`, whose source names the setting. The
 * question and the answer are masked like any other argument. Never throws.
 */
export function recordAutoAnswer(
  trail: AuditTrail,
  input: {
    callId: string;
    question: string;
    answer: string;
    source: string;
    /** Which rule chose the answer; older callers give none */
    basis?: AutoAnswer["basis"];
    session?: string;
  },
): void {
  try {
    trail.decision({
      callId: input.callId,
      tool: "question",
      args: JSON.stringify({ question: input.question, answer: input.answer }),
      policy: "allow",
      by: "system",
      source: input.source,
      reason: input.basis
        ? `Answered for the person, by ${basisLabel(input.basis)}; nobody was asked.`
        : "Answered for the person; nobody was asked.",
      ...(input.session ? { session: input.session } : {}),
    });
  } catch {
    // the audit never blocks a question
  }
}
