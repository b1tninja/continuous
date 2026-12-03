import type { TaskPlan } from "core/index.js";
import { formatTaskProgress } from "core/util/taskPlan.js";
import { Box, Text } from "ink";
import React, { useEffect, useState } from "react";

import {
  getSessionPlanFile,
  getSessionTaskPlan,
  onTaskPlanChange,
} from "../../session.js";
import {
  expandedTaskLines,
  isTaskListExpanded,
  onTaskListExpandedChange,
} from "../taskListExpand.js";

/** Whether Ctrl+T has the task list open, re-rendering when it flips. */
function useTaskListOpen(): boolean {
  const [open, setOpen] = useState(isTaskListExpanded);
  useEffect(() => onTaskListExpandedChange(setOpen), []);
  return open;
}

/** The plan file's name ("add-retry.md"), when the session has one. */
function planFileName(): string | undefined {
  try {
    return getSessionPlanFile()?.split("/").pop();
  } catch {
    return undefined;
  }
}

/** The session's task list, re-rendering when it changes. */
export function useTaskPlan(): TaskPlan | undefined {
  const [plan, setPlan] = useState<TaskPlan | undefined>(() => {
    try {
      return getSessionTaskPlan();
    } catch {
      return undefined;
    }
  });
  useEffect(() => onTaskPlanChange(setPlan), []);
  return plan;
}

/**
 * One line above the prompt: "Tasks 3/8 Running migrations", and the plan
 * file's name when the list came from a plan. Shown while the session has a
 * task list.
 */
export const TaskProgressStrip: React.FC<{ plan?: TaskPlan }> = ({ plan }) => {
  const live = useTaskPlan();
  const open = useTaskListOpen();
  const progress = formatTaskProgress(plan ?? live);
  if (!progress) {
    return null;
  }
  const planFile = planFileName();
  const items = (plan ?? live)?.items ?? [];
  return (
    <Box flexDirection="column">
      <Box paddingLeft={1}>
        <Text color="dim">Tasks </Text>
        <Text color="cyan" wrap="truncate-end">
          {progress}
        </Text>
        {planFile && <Text color="dim"> · plan {planFile}</Text>}
        <Text color="dim"> · ctrl+t {open ? "hides" : "shows"} the list</Text>
      </Box>
      {open &&
        expandedTaskLines(items).map((line, index) => (
          <Box key={index} paddingLeft={3}>
            <Text wrap="truncate-end">{line}</Text>
          </Box>
        ))}
    </Box>
  );
};
