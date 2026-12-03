/**
 * The environment gatherer (plans/research/env-disclosure-master-plan.md,
 * row ENV6): one async read per session of the facts the renderer in
 * ./environmentPrompt needs, frozen into an `EnvironmentSnapshot`.
 *
 * Every read goes through `GatherDeps`, so a test supplies the machine and
 * the default (`nodeGatherDeps`) is the only place that touches the real one.
 * Every read is in a try/catch: a failed read leaves the field out, it never
 * throws and never stops a session. Git runs through `execFile` (no shell)
 * with a 2 second limit and a cap on the output.
 *
 * Nothing here is wired into a prompt yet.
 */
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import os from "node:os";

import { environmentFactsOf, isWslVersionString } from "./environmentFacts";
import type { EnvironmentSnapshot } from "./environmentPrompt";
import {
  shellFactsOf,
  type ShellFacts,
  type ShellFactsSources,
} from "./shellDescription";

export const GIT_TIMEOUT_MS = 2000;
export const GIT_OUTPUT_CAP = 64 * 1024;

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
  env: Readonly<Record<string, string | undefined>>;
  now: () => Date;
  timeZone?: string;
  locale?: string;
  /** The text of a file, or `undefined` when it cannot be read. */
  readText: (path: string) => Promise<string | undefined>;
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
  /** The workspace folders (editor surfaces). */
  roots?: readonly string[];
  /** The editor's remote name, when there is one. */
  remoteName?: string;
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

/** `YYYY-MM-DD` of the person's local calendar day. */
export function localDayOf(date: Date): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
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

async function gatherGit(
  deps: GatherDeps,
  cwd: string | undefined,
): Promise<EnvironmentSnapshot["git"]> {
  if (!cwd) return undefined;
  const inside = await runGit(deps, cwd, [
    "rev-parse",
    "--is-inside-work-tree",
  ]);
  if (!inside.ok || inside.stdout.trim() !== "true") {
    return { isRepo: false };
  }
  const [branch, status] = await Promise.all([
    runGit(deps, cwd, ["branch", "--show-current"]),
    runGit(deps, cwd, ["status", "--porcelain", "-z"]),
  ]);
  const name = branch.ok ? branch.stdout.trim() : "";
  return {
    isRepo: true,
    branch: name === "" ? undefined : name,
    statusZ: status.ok ? status.stdout : undefined,
    statusTimedOut: status.timedOut || undefined,
  };
}

/** Read the machine once and return the frozen snapshot. Never throws. */
export async function gatherEnvironment(
  deps: GatherDeps,
  input: GatherInput,
): Promise<EnvironmentSnapshot> {
  const now = deps.now();
  const onLinux = deps.platform === "linux";
  const [osRelease, procVersion, cgroupText, dockerenv, containerenv, alpine] =
    onLinux
      ? await Promise.all([
          safeRead(deps, "/etc/os-release"),
          safeRead(deps, "/proc/version"),
          safeRead(deps, "/proc/1/cgroup"),
          safeRead(deps, "/.dockerenv"),
          safeRead(deps, "/run/.containerenv"),
          safeRead(deps, "/etc/alpine-release"),
        ])
      : [];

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

  const shell: ShellFacts = shellFactsOf({
    ...input.shell,
    platform: deps.platform,
    remoteName: input.remoteName,
    facts: {
      os: facts.os,
      userland: facts.userland,
      container: facts.container,
    },
    hostWsl: onLinux
      ? isWslVersionString(procVersion, deps.env.WSL_DISTRO_NAME)
      : undefined,
  });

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
      roots: input.roots,
    },
    git: await gatherGit(deps, input.cwd),
    neverSend: deps.hostName ? { hostName: deps.hostName } : undefined,
  };
}

/** The real machine. The only place in this file that reads it. */
export function nodeGatherDeps(): GatherDeps {
  let userName: string | undefined;
  try {
    userName = os.userInfo().username;
  } catch {
    userName = undefined;
  }
  const resolved = Intl.DateTimeFormat().resolvedOptions();
  return {
    platform: process.platform,
    arch: process.arch,
    release: os.release(),
    homedir: os.homedir(),
    userName,
    hostName: os.hostname(),
    env: process.env,
    now: () => new Date(),
    timeZone: resolved.timeZone,
    locale: resolved.locale,
    readText: async (path) => {
      try {
        return await readFile(path, "utf8");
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
