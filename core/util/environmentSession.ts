/**
 * The editor's session environment (plans/research/env-disclosure-master-plan.md
 * 3.3, 3.6 and 3.7, rows ENV13, ENV14 and ENV33). The webview asks core once
 * per session; core gathers the snapshot for the workspace, renders the three
 * texts once, and freezes the terminal executor at the shell the snapshot
 * names, so the prompt and the executor cannot disagree when the setting
 * changes during the session.
 *
 * A resumed session sends its saved environment back. Its texts come back
 * unchanged; when the workspace folders or the terminal shell setting are not
 * the ones it was told about, the executor runs with the shell set now and a
 * change notice waits for the next user message (./environmentResume).
 *
 * With the disclosure off (`environment.detail: off`, or
 * `CONTINUOUS_ENV_DISCLOSURE=legacy`) nothing is gathered and the answer says
 * so: the webview then builds its requests as before the disclosure.
 */
import type { EnvironmentOff, SessionEnvironment } from "..";

import type { Surface } from "./environmentContract";
import type { DisclosureDecision } from "./environmentDetail";
import { renderEnvironment } from "./environmentPrompt";
import { checkResumedEnvironment } from "./environmentResume";
import {
  DEFAULT_DETAIL,
  frozenTerminalShell,
  gatherSessionEnvironment,
  isEnvironmentSnapshot,
  type SessionGatherInput,
} from "./environmentSnapshot";
import { setSessionTerminalShell } from "./shell";

/** Chat, agent and plan get the same bytes, so a mode switch keeps the prefix. */
export const EDITOR_SURFACE: Surface = "ide-agent";

export interface EditorEnvironmentInput {
  /** The session's saved environment, when it has one. */
  saved?: SessionEnvironment;
  workspaceDirs: () => Promise<string[]>;
  remoteName?: () => Promise<string | undefined>;
  /** The editor's name and version, for the first-message block (a new session only). */
  editor?: () => Promise<{ name: string; version?: string } | undefined>;
  /** The decision in force (core/util/environmentDetail.ts); on, at standard, when absent. */
  disclosure?: Pick<DisclosureDecision, "mode" | "detail" | "source">;
  /** For tests: passed to the gatherer. */
  gather?: Partial<SessionGatherInput>;
}

function stringsOf(env: SessionEnvironment): SessionEnvironment["strings"] {
  const d = renderEnvironment(env.snapshot, {
    surface: EDITOR_SURFACE,
    detail: env.detail,
  });
  return {
    systemLine: d.systemLine,
    toolSentence: d.toolSentence,
    firstMessageBlock: d.firstMessageBlock,
  };
}

export async function editorSessionEnvironment(
  input: EditorEnvironmentInput,
): Promise<SessionEnvironment | EnvironmentOff> {
  if (input.disclosure?.mode === "legacy") {
    // Nothing is gathered, and the executor follows the setting as before
    setSessionTerminalShell(undefined);
    return { off: true, source: input.disclosure.source };
  }
  // The setting as it is now, not a shell an earlier session froze
  setSessionTerminalShell(undefined);
  const [roots, remoteName] = await Promise.all([
    input.workspaceDirs().catch(() => [] as string[]),
    input.remoteName ? input.remoteName().catch(() => undefined) : undefined,
  ]);
  const saved = input.saved;
  if (saved && isEnvironmentSnapshot(saved.snapshot)) {
    const withStrings = saved.strings
      ? saved
      : { ...saved, strings: stringsOf(saved) };
    const check = await checkResumedEnvironment(withStrings, {
      roots,
      remoteName,
      surface: EDITOR_SURFACE,
      gather: input.gather,
    });
    setSessionTerminalShell(check.shell);
    return check.environment;
  }
  const editor = input.editor
    ? await input.editor().catch(() => undefined)
    : undefined;
  const snapshot = await gatherSessionEnvironment({
    roots,
    remoteName,
    ...(editor?.name ? { editor } : {}),
    ...input.gather,
  });
  setSessionTerminalShell(frozenTerminalShell(snapshot));
  const env: SessionEnvironment = {
    snapshot,
    detail: input.disclosure?.detail ?? DEFAULT_DETAIL,
  };
  return { ...env, strings: stringsOf(env) };
}
