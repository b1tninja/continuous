/**
 * The per-turn context: the editor's state and the commands the agent
 * started that are still running, told on a message the person typed, and
 * only when it changed since it was last told
 * (plans/research/env-disclosure-master-plan.md 3.7, rows editorDelta,
 * openTabs and runningCommands of the contract).
 *
 * Each block is an S3 notice (./environmentMessages): it is recorded against
 * the newest user message when the request for that message is built, saved
 * with the session, and rides on that same message in every later request.
 * Earlier bytes never change, so the cached prefix holds.
 *
 * The names in it were sanitised by the renderer in core
 * (./environmentEditor, `nameRenderer`); this module only puts the parts
 * together and decides what changed. It has no node imports, so the
 * editor's webview builds it too.
 */
import type { EnvironmentNotice } from "./environmentMessages";
import { CONTEXT_CLOSE } from "./environmentUpdate";

export const EDITOR_BLOCK_OPEN = '<context name="editor">';
export const COMMANDS_BLOCK_OPEN = '<context name="commands">';

/** The editor's state as core rendered it for one message (./environmentEditor). */
export interface EditorTurnParts {
  /** The state told, without the attachment note: the next state is compared with it. */
  key: string;
  /** The first line: what the paths are relative to, and that they are data. */
  header: string;
  /** The active file and the other visible editors. */
  lines: string[];
  /** Nothing is open: no active file, no other editor and no tab. */
  empty: boolean;
  /** At detail `full`: the set of open tabs, to compare. */
  tabsKey?: string;
  /** At detail `full`: the open tabs line. */
  tabsLine?: string;
}

/** One command the agent started that is still running, its text sanitised by core. */
export interface RunningCommandInfo {
  /** The id the model passes to read and stop it (`cmd-3`, `bg-1-...`). */
  id: string;
  /** The tool call that started it, so a session lists only its own. */
  toolCallId?: string;
  command: string;
  /** When it started, in ms since the epoch. */
  startedAt: number;
}

/** What `environment/turnContext` answers: the parts the session's level allows. */
export interface TurnContextAnswer {
  /** Absent when the level leaves the editor's state out, or there is no editor. */
  editor?: EditorTurnParts;
  /** Absent when the level leaves the running commands out. */
  commands?: RunningCommandInfo[];
}

/** The sentence after the running commands: how to check and end them. */
export const IDE_COMMANDS_ADVICE =
  "Check them before starting another server or watcher; end one with stop_command.";
export const CLI_COMMANDS_ADVICE =
  "Check them before starting another server or watcher; read one with CheckBackgroundJob.";
export const NO_COMMANDS_RUNNING = "No commands you started are still running.";
/** The most commands listed by name. */
export const MAX_COMMANDS = 10;

/** `6 minutes ago`, from a start time and the time the block is built. */
export function startedAgo(startedAt: number, now: number): string {
  const minutes = Math.floor(Math.max(0, now - startedAt) / 60_000);
  if (minutes < 1) return "less than a minute ago";
  if (minutes < 120) {
    return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  }
  return `${Math.floor(minutes / 60)} hours ago`;
}

/** The commands block, or the one-time line once the last of them ended. */
export function commandsBlock(
  commands: readonly RunningCommandInfo[],
  now: number,
  advice: string = IDE_COMMANDS_ADVICE,
): string {
  if (commands.length === 0) {
    return [COMMANDS_BLOCK_OPEN, NO_COMMANDS_RUNNING, CONTEXT_CLOSE].join("\n");
  }
  const shown = commands
    .slice(0, MAX_COMMANDS)
    .map(
      (c) =>
        `\`${c.command}\` (started ${startedAgo(c.startedAt, now)}, id ${c.id})`,
    );
  const more = commands.length - shown.length;
  if (more > 0) shown.push(`and ${more} more`);
  return [
    COMMANDS_BLOCK_OPEN,
    `Commands you started that are still running: ${shown.join(", ")}. ${advice}`,
    CONTEXT_CLOSE,
  ].join("\n");
}

/** The set of running commands, as told: their ids, sorted. */
export function commandsKey(commands: readonly RunningCommandInfo[]): string {
  return commands
    .map((c) => c.id)
    .sort()
    .join(",");
}

/** The editor block for one message; the tabs line only when asked for. */
export function editorBlock(parts: EditorTurnParts, withTabs: boolean): string {
  const lines = [EDITOR_BLOCK_OPEN, parts.header, ...parts.lines];
  if (withTabs && parts.tabsLine) lines.push(parts.tabsLine);
  lines.push(CONTEXT_CLOSE);
  return lines.join("\n");
}

function newest(
  notices: readonly EnvironmentNotice[],
  kind: "editor" | "commands",
  fromTurn: number,
): EnvironmentNotice | undefined {
  for (let i = notices.length - 1; i >= 0; i--) {
    const n = notices[i];
    if (n.kind === kind && n.userTurn >= fromTurn) return n;
  }
  return undefined;
}

export interface TurnContextInput {
  notices: readonly EnvironmentNotice[];
  /** The user message the blocks go on, counted from 0. */
  userTurn: number;
  /**
   * Blocks on user messages before this one are not counted as told: the
   * conversation was compacted past them, or the session was resumed, so
   * the full state is told again.
   */
  fromTurn: number;
  /** Absent: the editor's state is not told (level, or no editor). */
  editor?: EditorTurnParts;
  /** Absent: the running commands are not told (level). */
  commands?: readonly RunningCommandInfo[];
  now: number;
  localDay: string;
  advice?: string;
}

/**
 * The notices to add on `userTurn`: an editor block when the editor's state
 * (or, at `full`, its set of tabs) is not the one last told, and a commands
 * block when the set of running commands is not the one last told. Nothing
 * when nothing changed, and nothing when the message already carries one
 * (a retry of the same message keeps its bytes).
 */
export function turnContextNotices(
  input: TurnContextInput,
): EnvironmentNotice[] {
  const { notices, userTurn } = input;
  if (userTurn < 0) return [];
  const already = notices.some(
    (n) =>
      (n.kind === "editor" || n.kind === "commands") && n.userTurn >= userTurn,
  );
  if (already) return [];
  const add: EnvironmentNotice[] = [];
  const base = { userTurn, localDay: input.localDay };
  const parts = input.editor;
  if (parts) {
    const last = newest(notices, "editor", input.fromTurn);
    const tabsKey = parts.tabsKey ?? "";
    const editorChanged = last ? last.key !== parts.key : !parts.empty;
    const tabsChanged = last
      ? (last.tabsKey ?? "") !== tabsKey
      : tabsKey !== "";
    if (editorChanged || tabsChanged) {
      add.push({
        ...base,
        kind: "editor",
        key: parts.key,
        ...(parts.tabsKey === undefined ? {} : { tabsKey: parts.tabsKey }),
        text: editorBlock(parts, tabsChanged),
      });
    }
  }
  if (input.commands) {
    const last = newest(notices, "commands", input.fromTurn);
    const key = commandsKey(input.commands);
    const changed =
      input.commands.length > 0
        ? !last || last.key !== key
        : !!last && last.key !== "";
    if (changed) {
      add.push({
        ...base,
        kind: "commands",
        key,
        text: commandsBlock(input.commands, input.now, input.advice),
      });
    }
  }
  return add;
}
