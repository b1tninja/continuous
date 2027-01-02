import type { LoopBudget, LoopState } from "core";
import { LOOP_BUDGET_BOUNDS } from "core/util/loopMode";
import { useId } from "react";
import { useAppSelector } from "../../redux/hooks";
import { selectLoopCapProblems } from "../../redux/thunks/loopCaps";

/** The cost and request fields of the limits editor, as typed. */
export interface LoopCapDraft {
  cost: string;
  requests: string;
}

const count = (n: number) => n.toLocaleString("en-US");

const FIELDS = [
  {
    key: "cost",
    limit: "maxCostUsd",
    problem: "cost",
    label: "Cost in $ (0: none)",
    step: "any",
    title: `US dollars at list price, from ${LOOP_BUDGET_BOUNDS.maxCostUsd.min} to ${count(LOOP_BUDGET_BOUNDS.maxCostUsd.max)}. The loop stops when it has cost this much.`,
  },
  {
    key: "requests",
    limit: "maxTurns",
    problem: "turns",
    label: "Requests (0: none)",
    step: "1",
    title: `Model requests of the whole loop, from ${count(LOOP_BUDGET_BOUNDS.maxTurns.min)} to ${count(LOOP_BUDGET_BOUNDS.maxTurns.max)}. The loop stops when it has made this many.`,
  },
] as const;

export function capDraftOf(budget: LoopBudget): LoopCapDraft {
  return {
    cost: String(budget.maxCostUsd ?? 0),
    requests: String(budget.maxTurns ?? 0),
  };
}

/** The caps the draft changes; one left as it was is not sent. */
export function capChangeOf(
  budget: LoopBudget,
  draft: LoopCapDraft,
): Pick<LoopBudget, "maxCostUsd" | "maxTurns"> {
  const change: Pick<LoopBudget, "maxCostUsd" | "maxTurns"> = {};
  for (const { key, limit } of FIELDS) {
    const value = Number(draft[key]);
    if (value !== (budget[limit] ?? 0)) change[limit] = value;
  }
  return change;
}

/**
 * The loop's cost and request limits. A limit that cannot be kept (a cost
 * limit on a model with no price) is off and says why; one already set can
 * still be cleared.
 */
export function LoopCapFields({
  loop,
  draft,
  onChange,
  fieldClass,
}: {
  loop: LoopState;
  draft: LoopCapDraft;
  onChange: (change: Partial<LoopCapDraft>) => void;
  fieldClass: string;
}) {
  const id = useId();
  const cost = useAppSelector((s) => selectLoopCapProblems(s, loop).cost);
  const turns = useAppSelector((s) => selectLoopCapProblems(s, loop).turns);
  const problems = { cost, turns };
  const notes = [...new Set([cost, turns])].filter((n): n is string => !!n);
  return (
    <>
      {FIELDS.map((f) => {
        const problem = problems[f.problem];
        return (
          <label
            key={f.key}
            title={problem ?? f.title}
            className="flex shrink-0 items-center gap-0.5 py-1"
          >
            {f.label}
            <input
              type="number"
              data-testid={`loop-limit-${f.key}`}
              min={0}
              step={f.step}
              value={draft[f.key]}
              disabled={
                !!problem && !loop.budget[f.limit] && !Number(draft[f.key])
              }
              aria-describedby={problem ? id : undefined}
              onChange={(e) => onChange({ [f.key]: e.target.value })}
              className={`${fieldClass} disabled:opacity-50`}
            />
          </label>
        );
      })}
      {notes.length > 0 && (
        <div
          id={id}
          data-testid="loop-limit-problem"
          className="w-full min-w-0 break-words text-description"
        >
          {notes.join(" ")}
        </div>
      )}
    </>
  );
}
