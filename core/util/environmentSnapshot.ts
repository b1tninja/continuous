/**
 * The environment gatherer (plans/research/env-disclosure-master-plan.md,
 * sections 3.2 and 3.4, row ENV6): one read per session of the facts the
 * renderer in ./environmentPrompt needs, frozen into an `EnvironmentSnapshot`.
 * The snapshot is saved with the session and reused on resume, so a resumed
 * session keeps the bytes it started with.
 *
 * Every read goes through `GatherDeps`, so a test supplies the machine and
 * the default (`nodeGatherDeps`) is the only place that touches the real one.
 * Every read is in a try/catch: a failed read leaves the field out, it never
 * throws and never stops a session. Git runs through `execFile` (no shell)
 * with a 2 second limit and a cap on the output, so a slow repository cannot
 * hold up the first request.
 *
 * Two layers:
 * - `gatherEnvironment(deps, input)` and `baseSnapshotOf(deps, input)`: the
 *   machine through `deps`, the executor's shell facts from the caller;
 * - `gatherSessionEnvironment(input)` and `baseSnapshot(input)`: what the CLI
 *   and the editor call. They read the executor from the shell settings
 *   (`executionShell` in ./shell) and the machine from `nodeGatherDeps`.
 *
 * `baseSnapshot` is the synchronous half (no git). It renders the same system
 * line and tool sentence as the gathered snapshot, so a caller that cannot
 * wait still has the session's S0 and S1 bytes.
 */
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import os from "node:os";

import type { Detail } from "./environmentContract";
import { environmentFactsOf, isWslVersionString } from "./environmentFacts";
import type { EnvironmentSnapshot } from "./environmentPrompt";
// The local day lives in the node-free ./environmentUpdate (the webview
// needs it for the date notice); re-exported here for the gatherer's callers
import { localDayOf } from "./environmentUpdate";
import {
  configuredTerminalShellPreference,
  executionShell,
  getTerminalShellPreference,
  resolveShell,
  type ShellEnvironment,
  type TerminalShellPreference,
} from "./shell";
import {
  shellFactsOf,
  type EnvFact,
  type ShellFacts,
  type ShellFactsSources,
  type YesNoUnknown,
} from "./shellDescription";

export { localDayOf };

export const GIT_TIMEOUT_MS = 2000;
export const GIT_OUTPUT_CAP = 64 * 1024;
export const DETAIL_LEVELS: readonly Detail[] = ["minimal", "standard", "full"];
export const DEFAULT_DETAIL: Detail = "standard";

export interface ExecResult {
  ok: boolean;
  stdout: string;
  timedOut: boolean;
}

export interface GatherDeps {
  platform: string;
  arch: string;
  release: string;
  homedir: string;
  userName?: string;
  hostName?: string;
  /** The non-internal interface addresses: never sent, only withheld. */
  addresses?: readonly string[];
  env: Readonly<Record<string, string | undefined>>;
  now: () => Date;
  timeZone?: string;
  locale?: string;
  /** The text of a file, or `undefined` when it cannot be read. */
  readText: (path: string) => Promise<string | undefined>;
  /** The same, synchronously, for `baseSnapshotOf`; absent reads nothing. */
  readTextSync?: (path: string) => string | undefined;
  /** Run a program with no shell. Must not throw. */
  exec: (
    file: string,
    args: readonly string[],
    options: { cwd: string; timeoutMs: number; maxBytes: number },
  ) => Promise<ExecResult>;
}

export interface GatherInput {
  /** The working folder (CLI surfaces). */
  cwd?: string;
  /** The workspace folders (editor surfaces), paths or file URIs. */
  roots?: readonly string[];
  /** Where git runs; by default the cwd, or the first root that is a local folder. */
  gitCwd?: string;
  /** Leave git out. A remote window always does: the local git cannot read the remote repository. */
  skipGit?: boolean;
  /** The editor's remote name, when there is one. */
  remoteName?: string;
  /**
   * Whether this process runs inside WSL, when the caller already knows. The
   * synchronous half uses it when it cannot read `/proc/version`.
   */
  hostWsl?: boolean;
  /** The editor's own name and version (`ideInfo`); absent in the terminal agent. */
  editor?: EnvironmentSnapshot["editor"];
  /** The executor, from the shell module: see `ShellFactsSources`. */
  shell: Pick<
    ShellFactsSources,
    | "executionShell"
    | "executable"
    | "preference"
    | "containerNetwork"
    | "defaultImage"
    | "wslInterop"
    | "remoteGuessed"
  >;
}

const LINUX_FILES = [
  "/etc/os-release",
  "/proc/version",
  "/proc/1/cgroup",
  "/.dockerenv",
  "/run/.containerenv",
  "/etc/alpine-release",
] as const;

type LinuxReads = (string | undefined)[];

const LOCAL_REMOTE_NAMES = ["", "local", "na"];

/** Whether an editor remote name means another machine (SSH, WSL window, dev container). */
export function isRemoteName(remoteName: string | undefined): boolean {
  return !LOCAL_REMOTE_NAMES.includes((remoteName ?? "").trim().toLowerCase());
}

async function safeRead(
  deps: GatherDeps,
  path: string,
): Promise<string | undefined> {
  try {
    return await deps.readText(path);
  } catch {
    return undefined;
  }
}

function safeReadSync(deps: GatherDeps, path: string): string | undefined {
  try {
    return deps.readTextSync?.(path);
  } catch {
    return undefined;
  }
}

/** The `ID=` and `ID_LIKE=` words of `/etc/os-release`. */
export function osReleaseIds(text: string | undefined): string[] {
  if (!text) return [];
  const ids: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^(?:ID|ID_LIKE)=(.*)$/.exec(line.trim());
    if (m) {
      const value = (m[1] ?? "").replace(/^["']|["']$/g, "");
      ids.push(...value.split(/\s+/).filter(Boolean));
    }
  }
  return ids;
}

/** `minimal`, `standard` or `full`, in any case; anything else is `undefined`. */
export function parseEnvDetail(value: unknown): Detail | undefined {
  if (typeof value !== "string") return undefined;
  const v = value.trim().toLowerCase();
  return (DETAIL_LEVELS as readonly string[]).includes(v)
    ? (v as Detail)
    : undefined;
}

/** A local folder from a root that may be a `file://` URI; `undefined` for any other scheme. */
export function localFolderOf(root: string): string | undefined {
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(root)) return root;
  if (!/^file:\/\//i.test(root)) return undefined;
  try {
    const path = decodeURIComponent(new URL(root).pathname);
    return /^\/[A-Za-z]:/.test(path) ? path.slice(1) : path;
  } catch {
    return undefined;
  }
}

async function runGit(
  deps: GatherDeps,
  cwd: string,
  args: readonly string[],
): Promise<ExecResult> {
  try {
    return await deps.exec("git", args, {
      cwd,
      timeoutMs: GIT_TIMEOUT_MS,
      maxBytes: GIT_OUTPUT_CAP,
    });
  } catch {
    return { ok: false, stdout: "", timedOut: false };
  }
}

interface GitReads {
  git: EnvironmentSnapshot["git"];
  /** The git identity: only for the never-send list. */
  userName?: string;
  userEmail?: string;
}

function trimmed(result: ExecResult): string | undefined {
  const text = result.ok ? result.stdout.trim() : "";
  return text === "" ? undefined : text;
}

async function gatherGit(
  deps: GatherDeps,
  cwd: string | undefined,
): Promise<GitReads> {
  if (!cwd) return { git: undefined };
  const inside = await runGit(deps, cwd, [
    "rev-parse",
    "--is-inside-work-tree",
  ]);
  if (!inside.ok || inside.stdout.trim() !== "true") {
    return { git: { isRepo: false } };
  }
  const [branch, status, origin, name, email] = await Promise.all([
    runGit(deps, cwd, ["branch", "--show-current"]),
    runGit(deps, cwd, ["status", "--porcelain", "-z"]),
    runGit(deps, cwd, ["remote", "get-url", "origin"]),
    runGit(deps, cwd, ["config", "user.name"]),
    runGit(deps, cwd, ["config", "user.email"]),
  ]);
  return {
    git: {
      isRepo: true,
      branch: trimmed(branch),
      statusZ: status.ok ? status.stdout : undefined,
      statusTimedOut: status.timedOut || undefined,
      remoteUrl: trimmed(origin),
    },
    userName: trimmed(name),
    userEmail: trimmed(email),
  };
}

/** Where git runs for `input`, or `undefined` when it does not run. */
function gitCwdOf(input: GatherInput): string | undefined {
  if (input.skipGit || isRemoteName(input.remoteName)) return undefined;
  return (
    input.gitCwd ??
    input.cwd ??
    (input.roots ?? []).map(localFolderOf).find((r) => r !== undefined)
  );
}

function wslFact(hostWsl: boolean): EnvFact<YesNoUnknown> {
  return {
    value: hostWsl ? "yes" : "no",
    confidence: "known",
    source: "/proc/version",
  };
}

function assemble(
  deps: GatherDeps,
  input: GatherInput,
  linux: LinuxReads,
  reads: GitReads,
): EnvironmentSnapshot {
  const now = deps.now();
  const onLinux = deps.platform === "linux";
  const [osRelease, procVersion, cgroupText, dockerenv, containerenv, alpine] =
    linux;

  const facts = environmentFactsOf({
    platform: deps.platform,
    arch: deps.arch,
    remoteName: input.remoteName,
    userland: {
      osReleaseIds: osReleaseIds(osRelease),
      alpineRelease: alpine !== undefined,
    },
    container: {
      dockerenv: dockerenv !== undefined,
      containerenv: containerenv !== undefined,
      codespaces: deps.env.CODESPACES,
      remoteContainers: deps.env.REMOTE_CONTAINERS,
      cgroupText,
    },
  });

  let hostWsl: EnvFact<YesNoUnknown> | undefined;
  if (onLinux) {
    hostWsl =
      procVersion === undefined && input.hostWsl !== undefined
        ? wslFact(input.hostWsl)
        : isWslVersionString(procVersion, deps.env.WSL_DISTRO_NAME);
  }

  const shell: ShellFacts = shellFactsOf({
    ...input.shell,
    platform: deps.platform,
    remoteName: input.remoteName,
    facts: {
      os: facts.os,
      userland: facts.userland,
      container: facts.container,
    },
    hostWsl,
  });

  const neverSend: NonNullable<EnvironmentSnapshot["neverSend"]> = {
    hostName: deps.hostName,
    addresses: deps.addresses?.length ? [...deps.addresses] : undefined,
    gitUserName: reads.userName,
    gitUserEmail: reads.userEmail,
  };
  const anyNeverSend = Object.values(neverSend).some((v) => v !== undefined);

  return {
    version: 1,
    takenAt: now.toISOString(),
    localDay: localDayOf(now),
    timeZone: deps.timeZone,
    locale: deps.locale,
    platform: deps.platform,
    arch: deps.arch,
    osRelease: deps.release,
    shell,
    workspace: {
      home: deps.homedir,
      user: deps.userName,
      cwd: input.cwd,
      roots: input.roots ? [...input.roots] : undefined,
    },
    ...(input.editor?.name ? { editor: { ...input.editor } } : {}),
    git: reads.git,
    neverSend: anyNeverSend ? neverSend : undefined,
  };
}

/** Read the machine once and return the frozen snapshot. Never throws. */
export async function gatherEnvironment(
  deps: GatherDeps,
  input: GatherInput,
): Promise<EnvironmentSnapshot> {
  const linux: LinuxReads =
    deps.platform === "linux"
      ? await Promise.all(LINUX_FILES.map((p) => safeRead(deps, p)))
      : [];
  const reads = await gatherGit(deps, gitCwdOf(input));
  return assemble(deps, input, linux, reads);
}

/**
 * The snapshot without git, read synchronously. Its system line and tool
 * sentence are the same bytes as the gathered snapshot's.
 */
export function baseSnapshotOf(
  deps: GatherDeps,
  input: GatherInput,
): EnvironmentSnapshot {
  const linux: LinuxReads =
    deps.platform === "linux"
      ? LINUX_FILES.map((p) => safeReadSync(deps, p))
      : [];
  return assemble(deps, input, linux, { git: undefined });
}

function guarded<T>(read: () => T, fallback: T): T {
  try {
    return read();
  } catch {
    return fallback;
  }
}

/** The real machine. The only place in this file that reads it. */
export function nodeGatherDeps(): GatherDeps {
  const resolved = guarded<Intl.ResolvedDateTimeFormatOptions | undefined>(
    () => Intl.DateTimeFormat().resolvedOptions(),
    undefined,
  );
  return {
    platform: process.platform,
    arch: guarded(() => os.arch(), process.arch),
    release: guarded(() => os.release(), ""),
    homedir: guarded(() => os.homedir(), ""),
    userName: guarded<string | undefined>(
      () => os.userInfo().username,
      undefined,
    ),
    hostName: guarded<string | undefined>(() => os.hostname(), undefined),
    addresses: guarded<string[]>(
      () =>
        Object.values(os.networkInterfaces())
          .flat()
          .filter((a) => !!a && !a.internal)
          .map((a) => a!.address),
      [],
    ),
    env: process.env,
    now: () => new Date(),
    timeZone: resolved?.timeZone,
    locale: resolved?.locale,
    readText: async (path) => {
      try {
        return await readFile(path, "utf8");
      } catch {
        return undefined;
      }
    },
    readTextSync: (path) => {
      try {
        return readFileSync(path, "utf8");
      } catch {
        return undefined;
      }
    },
    exec: (file, args, options) =>
      new Promise((resolve) => {
        execFile(
          file,
          [...args],
          {
            cwd: options.cwd,
            timeout: options.timeoutMs,
            maxBuffer: options.maxBytes,
            windowsHide: true,
            encoding: "utf8",
          },
          (error, stdout) => {
            const e = error as
              (NodeJS.ErrnoException & { killed?: boolean }) | null;
            const capped = e?.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER";
            resolve({
              ok: e === null || capped,
              stdout: typeof stdout === "string" ? stdout : "",
              timedOut: e?.killed === true,
            });
          },
        );
      }),
  };
}

// ---------------------------------------------------------------------------
// The session layer: what the CLI and the editor call.

/** What a session's gather reads from the shell settings and the process. */
export interface SessionGatherInput extends ShellEnvironment {
  // The fields of ShellEnvironment, written out so the type survives in
  // packages that resolve core's declarations with node16 rules
  platform?: NodeJS.Platform;
  env?: Record<string, string | undefined>;
  terminalShell?: TerminalShellPreference | "default";
  /** The editor's remote name (`ideInfo.remoteName`); absent or `local` on this machine. */
  remoteName?: string;
  cwd?: string;
  roots?: readonly string[];
  gitCwd?: string;
  skipGit?: boolean;
  /** Whether `/proc/version` names WSL (the CLI inside a distribution). */
  hostWsl?: boolean;
  /** The editor's own name and version; the terminal agent has none. */
  editor?: { name: string; version?: string };
  /** For tests: the clock. */
  now?: Date;
  /** For tests: replaces the machine reads; Linux files then come from `files` only. */
  machine?: Partial<Omit<GatherDeps, "exec" | "readText" | "readTextSync">>;
  /** For tests: the Linux files, by path. */
  files?: Readonly<Record<string, string>>;
  /** For tests: runs `git <args>` in `cwd` and gives stdout, or throws. */
  git?: (args: string[], cwd: string) => Promise<string>;
  /** The git time limit; `GIT_TIMEOUT_MS` by default. */
  timeoutMs?: number;
}

function preferenceOf(
  input: ShellEnvironment,
): TerminalShellPreference | undefined {
  if (input.terminalShell === "default") return undefined;
  return input.terminalShell ?? getTerminalShellPreference(input.env);
}

/** The executor's facts as `GatherInput["shell"]`: from settings and the process alone. */
export function sessionShellSources(
  input: SessionGatherInput = {},
): GatherInput["shell"] {
  const remote = isRemoteName(input.remoteName);
  // A new snapshot reads the setting, not a shell an earlier session froze
  const opts: ShellEnvironment = {
    platform: input.platform,
    env: input.env,
    terminalShell:
      input.terminalShell ??
      configuredTerminalShellPreference(input.env) ??
      "default",
  };
  const preference = preferenceOf(opts);
  const resolved = remote
    ? undefined
    : guarded(() => resolveShell(opts), undefined);
  return {
    executionShell: guarded(
      () =>
        executionShell(
          remote ? (input.remoteName ?? "").trim() : undefined,
          opts,
        ),
      { kind: "unknown", source: "spawned", label: "not known" },
    ),
    executable: resolved?.executable,
    preference:
      preference?.kind === "wsl"
        ? { kind: "wsl", distro: preference.distro }
        : preference?.kind === "container"
          ? {
              kind: "container",
              runtime: preference.runtime,
              image: preference.image,
            }
          : undefined,
    // The container executor passes no network option, so `none` is in force
    containerNetwork: "none",
    // The WSL probe (ENV22) is not built yet
    wslInterop: "unknown",
  };
}

function sessionDeps(input: SessionGatherInput): GatherDeps {
  const real = nodeGatherDeps();
  const deps: GatherDeps = {
    ...real,
    platform: input.platform ?? real.platform,
    env: input.env ?? real.env,
    ...input.machine,
  };
  if (input.machine || input.files) {
    const files = input.files ?? {};
    deps.readText = async (path) => files[path];
    deps.readTextSync = (path) => files[path];
  }
  if (input.now) {
    const now = input.now;
    deps.now = () => now;
  }
  const timeoutMs = input.timeoutMs ?? GIT_TIMEOUT_MS;
  if (input.git) {
    const git = input.git;
    deps.exec = async (_file, args, options) => {
      try {
        return {
          ok: true,
          stdout: await git([...args], options.cwd),
          timedOut: false,
        };
      } catch (error) {
        const e = error as { killed?: boolean; code?: string } | undefined;
        return {
          ok: false,
          stdout: "",
          timedOut: !!e && (e.killed === true || e.code === "ETIMEDOUT"),
        };
      }
    };
  } else if (input.timeoutMs !== undefined) {
    const exec = real.exec;
    deps.exec = (file, args, options) =>
      exec(file, args, { ...options, timeoutMs });
  }
  return deps;
}

function gatherInputOf(input: SessionGatherInput): GatherInput {
  return {
    cwd: input.cwd,
    roots: input.roots,
    gitCwd: input.gitCwd,
    skipGit: input.skipGit,
    remoteName: input.remoteName,
    hostWsl: input.hostWsl,
    ...(input.editor ? { editor: input.editor } : {}),
    shell: sessionShellSources(input),
  };
}

/** The session's snapshot without git, synchronously (see `baseSnapshotOf`). */
export function baseSnapshot(
  input: SessionGatherInput = {},
): EnvironmentSnapshot {
  return baseSnapshotOf(sessionDeps(input), gatherInputOf(input));
}

/**
 * The whole snapshot, once per session: the machine, the executor from the
 * shell settings, and git (repository, branch, `status --porcelain -z`, the
 * origin URL) with the git identity for the never-send list. Never throws.
 */
export function gatherSessionEnvironment(
  input: SessionGatherInput = {},
): Promise<EnvironmentSnapshot> {
  return gatherEnvironment(sessionDeps(input), gatherInputOf(input));
}

/** A saved snapshot this version can reuse; anything else is regathered. */
export function isEnvironmentSnapshot(
  value: unknown,
): value is EnvironmentSnapshot {
  const v = value as Partial<EnvironmentSnapshot> | undefined;
  return (
    !!v &&
    typeof v === "object" &&
    v.version === 1 &&
    typeof v.localDay === "string" &&
    typeof v.platform === "string" &&
    !!v.shell &&
    typeof v.shell === "object" &&
    !!v.shell.shell &&
    !!v.workspace &&
    typeof v.workspace.home === "string"
  );
}

/** The executor facts the snapshot froze, as the shell preference to run with (ENV13). */
export function frozenTerminalShell(
  snapshot: EnvironmentSnapshot,
): TerminalShellPreference | "default" {
  const { wsl, container } = snapshot.shell;
  if (container) {
    const runtime =
      container.runtime === "docker" || container.runtime === "podman"
        ? container.runtime
        : undefined;
    return {
      kind: "container",
      ...(runtime ? { runtime } : {}),
      image: container.image,
    };
  }
  if (wsl) {
    return { kind: "wsl", ...(wsl.distro ? { distro: wsl.distro } : {}) };
  }
  return "default";
}
