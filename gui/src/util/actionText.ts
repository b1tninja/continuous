import type { ToolCallState } from "core";
import { BUILT_IN_GROUP_NAME, BuiltInToolNames } from "core/tools/builtIn";
import type { ToolCheckStep } from "../redux/thunks/toolCheck";

/**
 * The actions line above the input: one entry for each action of the current
 * turn that is being written, checked, waiting for the person or running, and
 * for a moment after it ends. An entry is a glyph for the kind of action and
 * a line of the form
 *
 *     <kind> · <what it acts on> · <state>
 *
 * "Terminal · npm test · running 12 s". The kind is a word a person uses,
 * not a tool's id; before the object is readable its place says what is being
 * written ("Terminal · writing a command"). Every string of the line is in
 * ACTION_TEXT below, and every value from the arguments is masked for display
 * (core/tools/permissions/displayMask.ts).
 */

export type ActionKind =
  | "terminal"
  | "edit"
  | "create"
  | "read"
  | "search"
  | "list"
  | "web"
  | "mcp"
  | "subagent"
  | "plan"
  | "other";

export type ActionState =
  | "arriving"
  | "checking"
  | "waiting"
  | "running"
  | "done"
  | "failed"
  | "refused"
  | "cancelled";

/** Every word of the actions line, in one place. */
export const ACTION_TEXT = {
  separator: " · ",
  /**
   * Per kind: the label, the heroicon when the tool names none of its own
   * (`toolCallIcon`, which the card uses), and what stands in for the object
   * while it is not readable yet. An MCP tool's label is its server's name and
   * any other tool's is its display title.
   */
  kind: {
    terminal: {
      label: "Terminal",
      icon: "CommandLineIcon",
      composing: "writing a command",
    },
    edit: {
      label: "Edit",
      icon: "PencilSquareIcon",
      composing: "writing an edit",
    },
    create: {
      label: "New file",
      icon: "DocumentPlusIcon",
      composing: "writing a file",
    },
    read: { label: "Read", icon: "DocumentIcon", composing: "choosing a file" },
    search: {
      label: "Search",
      icon: "MagnifyingGlassIcon",
      composing: "writing a query",
    },
    list: { label: "List", icon: "FolderIcon", composing: "choosing a folder" },
    web: {
      label: "Web",
      icon: "GlobeAltIcon",
      composing: "writing an address",
    },
    mcp: {
      label: "MCP",
      icon: "PuzzlePieceIcon",
      composing: "writing the request",
    },
    subagent: {
      label: "Subagent",
      icon: "UserGroupIcon",
      composing: "writing the task",
    },
    plan: {
      label: "Plan",
      icon: "ClipboardDocumentListIcon",
      composing: "writing the plan",
    },
    other: {
      label: "Tool",
      icon: "WrenchIcon",
      composing: "writing the request",
    },
  } satisfies Record<
    ActionKind,
    { label: string; icon: string; composing: string }
  >,
  /** Objects that are not an argument's value */
  workspaceFolder: "the workspace folder",
  openFile: "the open file",
  commandOutput: "command output",
  stopCommand: "stopping a command",
  lines: (from: unknown, to: unknown) =>
    `lines ${String(from ?? "start")} to ${String(to ?? "end")}`,
  /** The state, last on the line */
  arriving: (size: string) => `${size} so far`,
  received: (size: string) => `${size} received`,
  checking: "being checked",
  check: {
    arguments: "checking the arguments",
    "edit-file": "reading the file",
    rules: "checking your rules",
    reviewer: "asking the reviewer model",
    audit: "recording the refusal",
  } satisfies Record<ToolCheckStep, string>,
  waiting: "waiting for you",
  running: (elapsed: string) => (elapsed ? `running ${elapsed}` : "running"),
  waitingUpTo: (wait: string, elapsed: string) =>
    elapsed ? `waiting up to ${wait}, ${elapsed}` : `waiting up to ${wait}`,
  done: "done",
  failed: "failed",
  refused: "not run",
  cancelled: "cancelled",
  /** After the entries that fit: how many more there are */
  more: (n: number) => `+${n}`,
  /** The row's name for assistive technology */
  rowLabel: "Current actions",
  /** An entry's tooltip ends with what pressing it does */
  entryHint: "Press to see the arguments",
  close: "Close",
  /** The activity line beside Stop, for the two phases this line details */
  activity: {
    receiving: (n: number) =>
      n === 1 ? "Receiving an action" : `Receiving ${n} actions`,
    received: (n: number) =>
      n === 1 ? "Received an action" : `Received ${n} actions`,
    running: (n: number) =>
      n === 1 ? "Running an action" : `Running ${n} actions`,
    announceWriting: (label: string, composing: string) =>
      `${label}, ${composing}`,
  },
};

const KIND_BY_TOOL: Partial<Record<string, ActionKind>> = {
  [BuiltInToolNames.RunTerminalCommand]: "terminal",
  read_command_output: "terminal",
  stop_command: "terminal",
  [BuiltInToolNames.EditExistingFile]: "edit",
  [BuiltInToolNames.SingleFindAndReplace]: "edit",
  [BuiltInToolNames.MultiEdit]: "edit",
  [BuiltInToolNames.CreateNewFile]: "create",
  [BuiltInToolNames.ReadFile]: "read",
  [BuiltInToolNames.ReadFileRange]: "read",
  [BuiltInToolNames.ReadCurrentlyOpenFile]: "read",
  [BuiltInToolNames.GrepSearch]: "search",
  [BuiltInToolNames.FileGlobSearch]: "search",
  [BuiltInToolNames.CodebaseTool]: "search",
  [BuiltInToolNames.CodeNavigation]: "search",
  [BuiltInToolNames.SearchHistory]: "search",
  [BuiltInToolNames.SearchTools]: "search",
  [BuiltInToolNames.LSTool]: "list",
  [BuiltInToolNames.ViewSubdirectory]: "list",
  [BuiltInToolNames.FetchUrlContent]: "web",
  [BuiltInToolNames.SearchWeb]: "web",
  [BuiltInToolNames.Subagent]: "subagent",
  [BuiltInToolNames.PresentPlan]: "plan",
  [BuiltInToolNames.TaskList]: "plan",
};

export function actionKind(
  call: Pick<ToolCallState, "toolCall" | "tool">,
): ActionKind {
  const group = call.tool?.group;
  if (group && group !== BUILT_IN_GROUP_NAME) return "mcp";
  return KIND_BY_TOOL[call.toolCall.function?.name ?? ""] ?? "other";
}

/** The kind's name on the line: an MCP tool's server, another tool's title. */
export function actionLabel(
  call: Pick<ToolCallState, "toolCall" | "tool">,
  kind: ActionKind = actionKind(call),
): string {
  const words = ACTION_TEXT.kind[kind];
  if (kind === "mcp") return call.tool?.group ?? words.label;
  if (kind === "other") {
    return (
      call.tool?.displayTitle ?? (call.toolCall.function?.name || words.label)
    );
  }
  return words.label;
}
