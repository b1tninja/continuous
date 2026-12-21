import type { ChatHistoryItem } from "core/index.js";
import { Box, Text } from "ink";
import React, { useEffect, useRef, useState } from "react";

import { currentActionText, primaryAction } from "../currentAction.js";

/**
 * The action in progress, on a row of its own above the prompt. The row is
 * kept for the whole turn, with or without an action, so the prompt does not
 * move as actions come and go.
 */
export const CurrentActionLine: React.FC<{
  chatHistory: readonly ChatHistoryItem[];
  /** A turn is under way */
  active: boolean;
  /** A permission prompt is open */
  waiting: boolean;
}> = ({ chatHistory, active, waiting }) => {
  const action = active ? primaryAction(chatHistory, waiting) : undefined;
  const running = action?.call.status === "calling";
  // When each call was first seen running: its elapsed time counts from there
  const started = useRef(new Map<string, number>());
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [running]);

  if (!active) return null;

  let text = " ";
  if (action) {
    const id = action.call.toolCallId;
    const now = Date.now();
    if (running && !started.current.has(id)) started.current.set(id, now);
    text = currentActionText(action.call, {
      waiting,
      others: action.others,
      elapsedMs: now - (started.current.get(id) ?? now),
    });
  }
  return (
    <Box paddingX={1} height={1}>
      <Text color="dim" wrap="truncate-end">
        {text}
      </Text>
    </Box>
  );
};
