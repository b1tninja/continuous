import type { LoopState } from "core/index.js";
import { loopBudgetWarning } from "core/util/loopBudgetWarning.js";
import { loopUsage } from "core/util/loopUsage.js";
import { Box, Text } from "ink";
import React, { useEffect, useState } from "react";

import { sessionCostMark, sessionTokens } from "../../loop/loopSession.js";

/** How often the note looks again while one item runs. */
const LOOK_EVERY_MS = 10_000;

/** The warning from 80% of a loop limit, as the IDE shows it. */
export function loopBudgetNoteNow(
  loop: LoopState,
  now = new Date(),
): string | undefined {
  if (loop.status === "stopped") return undefined;
  try {
    const usage = loopUsage(loop, {
      sessionTokens: sessionTokens(),
      costMark: sessionCostMark(),
      now,
    });
    return loopBudgetWarning(loop, usage)?.text;
  } catch {
    return undefined;
  }
}

/**
 * One line when the loop has used 80% of a limit. Usage grows without the
 * loop changing, so it looks again on a clock of its own.
 */
export function LoopBudgetNote({
  loop,
  indent = false,
}: {
  loop: LoopState;
  indent?: boolean;
}) {
  const [, setTick] = useState(0);
  const live = loop.status === "running" || loop.status === "replanning";
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => setTick((t) => t + 1), LOOK_EVERY_MS);
    timer.unref?.();
    return () => clearInterval(timer);
  }, [live]);
  const note = loopBudgetNoteNow(loop);
  if (!note) return null;
  return (
    <Box paddingLeft={indent ? 1 : 0}>
      <Text color="yellow">{note}</Text>
    </Box>
  );
}
