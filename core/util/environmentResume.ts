/**
 * A resumed session in another folder or with another terminal shell
 * (plans/research/env-disclosure-master-plan.md 3.7, ENV33). The saved
 * snapshot keeps the session's first bytes (the system line, the terminal
 * tool's sentence and the first-message block), so the cached prefix of the
 * earlier turns is untouched. What changed is told once, in a notice on the
 * user message that continues the conversation:
 *
 * - another folder (the CLI's working folder, the editor's workspace folders):
 *   the folder and git facts are read again for it and replace the ones of
 *   the session's start; the platform and the shell are the snapshot's;
 * - another terminal shell (the setting changed since the session started):
 *   the session runs with the shell set now, and the notice gives its
 *   sentence, since the terminal tool's description is the old one.
 *
 * A resume in the same folder with the same shell changes nothing.
 */
import type { SessionEnvironment } from "..";

import { assertMayRender, type Surface } from "./environmentContract";
import {
  renderEnvironment,
  SNAPSHOT_NOTICE,
  WORKSPACE_DATA_NOTICE,
  type EnvironmentSnapshot,
} from "./environmentPrompt";
import {
  baseSnapshot,
  frozenTerminalShell,
  gatherSessionEnvironment,
  type SessionGatherInput,
} from "./environmentSnapshot";
import { CONTEXT_CLOSE, ENVIRONMENT_UPDATE_OPEN } from "./environmentUpdate";
import type { TerminalShellPreference } from "./shell";
import type { ShellFacts } from "./shellDescription";

export type Told = NonNullable<SessionEnvironment["told"]>;

/** The shell as far as the prompt describes it: what changes the tool sentence. */
export function shellKey(shell: ShellFacts): string {
  return JSON.stringify({
    kind: shell.shell.kind,
    source: shell.shell.source,
    label: shell.shell.label,
    wsl: shell.wsl ? (shell.wsl.distro ?? "") : null,
    container: shell.container
      ? [shell.container.runtime ?? "", shell.container.image]
      : null,
  });
}

function folderKey(folder: string, windows: boolean): string {
  let f = folder.trim();
  try {
    f = decodeURIComponent(f);
  } catch {
    // keep it as it is
  }
  f = f.replace(/\\/g, "/").replace(/\/+$/, "");
  return windows ? f.toLowerCase() : f;
}

/** Whether two workspaces are the same folder(s), as the platform compares paths. */
export function sameWorkspace(
  a: { cwd?: string; roots?: readonly string[] },
  b: { cwd?: string; roots?: readonly string[] },
  platform: string,
): boolean {
  const win = platform === "win32";
  const key = (w: { cwd?: string; roots?: readonly string[] }) =>
    JSON.stringify({
      cwd: w.cwd === undefined ? null : folderKey(w.cwd, win),
      roots: (w.roots ?? []).map((r) => folderKey(r, win)).sort(),
    });
  return key(a) === key(b);
}

/** What the model was told last: the snapshot's, until a change was told. */
export function toldOf(env: SessionEnvironment): Told {
  return (
    env.told ?? {
      cwd: env.snapshot.workspace.cwd,
      roots: env.snapshot.workspace.roots
        ? [...env.snapshot.workspace.roots]
        : undefined,
      shell: shellKey(env.snapshot.shell),
    }
  );
}

function mergedNeverSend(
  a: EnvironmentSnapshot["neverSend"],
  b: EnvironmentSnapshot["neverSend"],
): EnvironmentSnapshot["neverSend"] {
  if (!a && !b) return undefined;
  return {
    hostName: b?.hostName ?? a?.hostName,
    gitUserName: b?.gitUserName ?? a?.gitUserName,
    gitUserEmail: b?.gitUserEmail ?? a?.gitUserEmail,
    addresses: [...new Set([...(a?.addresses ?? []), ...(b?.addresses ?? [])])],
  };
}

const DROPPED = /^(Today's date|Time zone|Locale|Editor):/;

/**
 * The notice for what changed, or `undefined` when nothing is left to say
 * (at `minimal` a folder change carries no folder facts). The folder and git
 * lines are the renderer's, with its masks, caps and the workspace-data
 * notice; the date and the time zone stay the session's.
 */
export function renderEnvironmentChange(
  saved: SessionEnvironment,
  change: { folder?: EnvironmentSnapshot; shell?: ShellFacts },
  surface: Surface,
): string | undefined {
  const parts: string[] = [];
  if (change.folder) {
    const moved: EnvironmentSnapshot = {
      ...change.folder,
      platform: saved.snapshot.platform,
      arch: saved.snapshot.arch,
      osRelease: saved.snapshot.osRelease,
      shell: saved.snapshot.shell,
      neverSend: mergedNeverSend(
        saved.snapshot.neverSend,
        change.folder.neverSend,
      ),
    };
    const lines = renderEnvironment(moved, { surface, detail: saved.detail })
      .firstMessageBlock.split("\n")
      .slice(1, -1)
      .filter((l) => l !== SNAPSHOT_NOTICE && !DROPPED.test(l));
    if (lines.some((l) => l !== WORKSPACE_DATA_NOTICE)) {
      parts.push(
        "This session continues in another folder than the one it started in. These facts, read now, replace the folder and git facts given at the start:",
        ...lines,
      );
    }
  }
  if (change.shell) {
    const sentence = renderEnvironment(
      { ...saved.snapshot, shell: change.shell },
      { surface, detail: saved.detail },
    ).toolSentence;
    parts.push(
      `The terminal shell is not the one this session started with, so the terminal tool's description is out of date. ${sentence}`,
    );
  }
  if (parts.length === 0) return undefined;
  assertMayRender("environmentChange", "update");
  return [ENVIRONMENT_UPDATE_OPEN, ...parts, CONTEXT_CLOSE].join("\n");
}

export interface ResumeCheckInput {
  /** The CLI's working folder now. */
  cwd?: string;
  /** The editor's workspace folders now. */
  roots?: readonly string[];
  remoteName?: string;
  hostWsl?: boolean;
  surface: Surface;
  /** For tests: passed to the gatherer. */
  gather?: Partial<SessionGatherInput>;
}

export interface ResumeCheck {
  /** The environment with `told` and `pendingUpdate` brought up to date. */
  environment: SessionEnvironment;
  changed: boolean;
  /** The shell commands run in now (the editor freezes its executor at it). */
  shell: TerminalShellPreference | "default";
}

/**
 * Compares the saved environment with the folder and the shell setting now.
 * Git is read only when the folder changed. Never throws.
 */
export async function checkResumedEnvironment(
  saved: SessionEnvironment,
  input: ResumeCheckInput,
): Promise<ResumeCheck> {
  const told = toldOf(saved);
  const where = {
    cwd: input.cwd,
    roots: input.roots ? [...input.roots] : undefined,
    remoteName: input.remoteName,
    hostWsl: input.hostWsl,
    ...input.gather,
  };
  // The setting as it is now: a new snapshot never reads a frozen shell
  const now = baseSnapshot({ ...where, skipGit: true });
  const shell = frozenTerminalShell(now);
  const nowShell = shellKey(now.shell);
  const moved = !sameWorkspace(
    told,
    { cwd: input.cwd, roots: input.roots },
    saved.snapshot.platform,
  );
  const shellChanged = nowShell !== told.shell;
  if (!moved && !shellChanged) {
    return { environment: saved, changed: false, shell };
  }
  const folder = moved ? await gatherSessionEnvironment(where) : undefined;
  const text = renderEnvironmentChange(
    saved,
    { folder, shell: shellChanged ? now.shell : undefined },
    input.surface,
  );
  const next: SessionEnvironment = {
    ...saved,
    told: {
      ...(input.cwd === undefined ? {} : { cwd: input.cwd }),
      ...(input.roots === undefined ? {} : { roots: [...input.roots] }),
      shell: nowShell,
    },
  };
  if (text) next.pendingUpdate = text;
  return { environment: next, changed: true, shell };
}
