import type { ChatHistoryItem } from "core/index.js";
import { Box, Text } from "ink";
import React, { useEffect, useState } from "react";

import { ToolCallTitle } from "../../tools/ToolCallTitle.js";
import {
  isToolArgumentsExpanded,
  lastToolCall,
  onToolArgumentsExpandedChange,
  toolArgumentLines,
} from "../toolArgumentsExpand.js";

const STATE_TEXT = {
  generating: "arguments arriving",
  generated: "waiting",
  calling: "running",
  done: "done",
  errored: "failed",
  canceled: "cancelled",
} as const;

function useToolArgumentsOpen(): boolean {
  const [open, setOpen] = useState(isToolArgumentsExpanded);
  useEffect(() => onToolArgumentsExpandedChange(setOpen), []);
  return open;
}

/**
 * Ctrl+O: the newest tool call's arguments in full above the prompt, while
 * it waits, runs and after it ends. The transcript shows a call as one line
 * with its first argument; this is every argument, masked for display.
 */
export const ToolArgumentsPanel: React.FC<{
  chatHistory: readonly ChatHistoryItem[];
}> = ({ chatHistory }) => {
  const open = useToolArgumentsOpen();
  if (!open) return null;
  const call = lastToolCall(chatHistory);
  if (!call) {
    return (
      <Box paddingLeft={1}>
        <Text color="dim">No tool call yet · ctrl+o hides this line</Text>
      </Box>
    );
  }
  const lines = toolArgumentLines(call.parsedArgs);
  return (
    <Box flexDirection="column">
      <Box paddingLeft={1}>
        <Text color="dim">Arguments of </Text>
        <Text wrap="truncate-end">
          <ToolCallTitle
            toolName={call.toolCall.function.name}
            args={call.parsedArgs}
          />
        </Text>
        <Text color="dim">
          {" "}
          · {STATE_TEXT[call.status]} · ctrl+o hides them
        </Text>
      </Box>
      {lines.length === 0 ? (
        <Box paddingLeft={3}>
          <Text color="dim">This call has no arguments.</Text>
        </Box>
      ) : (
        lines.map((line, index) => (
          <Box key={index} paddingLeft={3}>
            <Text wrap="truncate-end">{line}</Text>
          </Box>
        ))
      )}
    </Box>
  );
};
