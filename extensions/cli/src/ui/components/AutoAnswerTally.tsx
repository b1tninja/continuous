import type { LoopAutoDecision } from "core/index.js";
import { answeredForYouSummary } from "core/util/autoAnswer.js";
import { Text } from "ink";
import React from "react";

/** One dim line: how many questions were answered for the person. */
export function AutoAnswerTally({
  decisions,
}: {
  decisions: LoopAutoDecision[] | undefined;
}) {
  const line = answeredForYouSummary(decisions ?? []);
  return line ? <Text color="dim">{line}</Text> : null;
}
