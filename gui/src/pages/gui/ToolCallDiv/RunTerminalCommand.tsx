import { ToolCallState } from "core";
import { UnifiedTerminalCommand } from "../../../components/UnifiedTerminal/UnifiedTerminal";
import {
  terminalStatusType,
  type TerminalStatusType,
} from "../../../components/UnifiedTerminal/terminalStatus";

interface RunTerminalCommandToolCallProps {
  command: string;
  toolCallState: ToolCallState;
  toolCallId: string | undefined;
}

export function RunTerminalCommand(props: RunTerminalCommandToolCallProps) {
  // For errored status, show any output (error messages)
  // Otherwise look for terminal output specifically
  const isErrored = props.toolCallState.status === "errored";
  const outputItem = isErrored
    ? props.toolCallState.output?.[0] // Get first output item for errors
    : props.toolCallState.output?.find((item) => item.name === "Terminal");

  const terminalContent = outputItem?.content || "";
  const statusMessage = outputItem?.status || "";
  const isRunning = props.toolCallState.status === "calling";

  // Determine status type
  let statusType: TerminalStatusType = "completed";
  if (isErrored) statusType = "failed";
  statusType = terminalStatusType(statusMessage, statusType, isRunning);

  return (
    <UnifiedTerminalCommand
      command={props.command}
      output={terminalContent}
      displayOutput={outputItem?.commandOutput?.display}
      status={statusType}
      statusMessage={statusMessage}
      toolCallState={props.toolCallState}
      toolCallId={props.toolCallId}
      commandOutput={outputItem?.commandOutput}
    />
  );
}
