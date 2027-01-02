import type { LoopState } from "core";
import { answeredForYouSummary } from "core/util/autoAnswer";
import {
  reviewAutoAnswers,
  reviewHeading,
  type ReviewedAnswer,
} from "core/util/autoAnswerReview";
import { useId, useMemo, useState } from "react";

function Answers({
  answers,
  id,
  label,
}: {
  answers: ReviewedAnswer[];
  id?: string;
  label: string;
}) {
  return (
    <ul
      id={id}
      aria-label={label}
      tabIndex={answers.length > 4 ? 0 : undefined}
      className="m-0 mt-0.5 max-h-40 list-none overflow-y-auto p-0"
    >
      {answers.map((a, i) => (
        <li
          key={i}
          data-testid="loop-auto-answer"
          className="mt-0.5 min-w-0 break-words"
        >
          <span className="text-foreground">{a.text}</span>{" "}
          <span className="text-description">({a.how})</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * What the loop decided for the person. While it runs, the last three
 * decisions and a count of the questions answered. Once it stops, the
 * high-stakes ones are listed for review. Either way the whole list opens,
 * each answer with the rule that chose it.
 */
export function AutoAnswerTally({ loop }: { loop: LoopState }) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const { autoDecisions, questions } = loop;
  const answers = useMemo(
    () => reviewAutoAnswers({ autoDecisions, questions }),
    [autoDecisions, questions],
  );
  const line = answeredForYouSummary(autoDecisions ?? []);
  const toCheck =
    loop.status === "stopped" ? answers.filter((a) => a.consequential) : [];
  const rest = toCheck.length
    ? answers.filter((a) => !a.consequential)
    : answers;
  const recent = (autoDecisions ?? [])
    .filter((d) => !(toCheck.length || open) || d.kind !== "question")
    .slice(-3);
  return (
    <>
      {recent.map((d, i) => (
        <div
          key={`${d.at}-${i}`}
          data-testid="loop-auto-decision"
          title={`By the system, under ${d.source}`}
          className="mt-0.5 truncate text-description"
        >
          {d.text}
        </div>
      ))}
      {toCheck.length > 0 && (
        <div
          data-testid="loop-auto-answer-review"
          className="mt-1 min-w-0 border-0 border-l-2 border-solid border-warning pl-2"
        >
          <div className="font-semibold break-words text-foreground">
            {reviewHeading(toCheck.length)}
          </div>
          <Answers answers={toCheck} label={reviewHeading(toCheck.length)} />
        </div>
      )}
      {line && (
        <div className="mt-0.5 flex min-w-0 flex-wrap items-baseline gap-x-1">
          <div
            data-testid="loop-auto-answer-tally"
            className="min-w-0 break-words text-description"
          >
            {line}
          </div>
          {rest.length > 0 && (
            <button
              type="button"
              data-testid="loop-auto-answer-toggle"
              aria-expanded={open}
              aria-controls={open ? listId : undefined}
              className="min-h-6 cursor-pointer border-none bg-transparent px-1 text-xs text-link hover:underline"
              onClick={() => setOpen(!open)}
            >
              {open
                ? "Hide answers"
                : toCheck.length
                  ? `Show ${rest.length} more`
                  : "Show answers"}
            </button>
          )}
        </div>
      )}
      {open && rest.length > 0 && (
        <Answers
          id={listId}
          answers={rest}
          label="Questions answered for you"
        />
      )}
    </>
  );
}
