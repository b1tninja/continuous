import type { LoopState } from "core/index.js";
import { answeredForYouSummary } from "core/util/autoAnswer.js";
import {
  answersToCheck,
  reviewAutoAnswers,
  reviewHeading,
  type ReviewedAnswer,
} from "core/util/autoAnswerReview.js";
import { Box, Text } from "ink";
import React from "react";

/** The key that opens and closes the whole list in `/loop`. */
export const AUTO_ANSWERS_KEY = "a";

/** High-stakes answers listed before the rest are counted. */
const SHOWN = 5;

const Answer = ({ a }: { a: ReviewedAnswer }) => (
  <Text color={a.consequential ? "yellow" : undefined}>
    {"  "}- {a.text} <Text color="dim">({a.how})</Text>
  </Text>
);

export function hasAutoAnswers(loop: LoopState | undefined): boolean {
  return !!loop?.autoDecisions?.some((d) => d.kind === "question");
}

/**
 * What the loop decided for the person: the last three decisions and how
 * many questions were answered. A stopped loop lists its high-stakes ones;
 * `all` lists every answer with the rule that chose it.
 */
export function AutoAnswerTally({
  loop,
  all = false,
}: {
  loop: LoopState;
  all?: boolean;
}) {
  const decisions = loop.autoDecisions ?? [];
  const line = answeredForYouSummary(decisions);
  const toCheck = answersToCheck(loop);
  const listed = all ? reviewAutoAnswers(loop) : toCheck.slice(0, SHOWN);
  const recent = decisions
    .filter((d) => listed.length === 0 || d.kind !== "question")
    .slice(-3);
  const more = all ? 0 : toCheck.length - listed.length;
  return (
    <Box flexDirection="column">
      {recent.map((d, i) => (
        <Text key={`${d.at}-${i}`} color="dim">
          {d.text} ({d.source})
        </Text>
      ))}
      {toCheck.length > 0 && (
        <Text color="yellow" bold>
          {reviewHeading(toCheck.length)}
        </Text>
      )}
      {listed.map((a, i) => (
        <Answer key={i} a={a} />
      ))}
      {more > 0 && <Text color="dim">{`  and ${more} more`}</Text>}
      {line && (
        <Text color="dim">
          {line} · {AUTO_ANSWERS_KEY} to {all ? "hide" : "show all"}
        </Text>
      )}
    </Box>
  );
}

/** One line above the prompt when a stopped loop left answers to review. */
export function AutoAnswerStrip({ loop }: { loop: LoopState }) {
  const count = answersToCheck(loop).length;
  if (count === 0) return null;
  return (
    <Box paddingLeft={1}>
      <Text color="yellow" wrap="truncate-end">
        {reviewHeading(count)} (/loop)
      </Text>
    </Box>
  );
}
