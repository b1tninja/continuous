import { execFile } from "child_process";
import type { Dirent } from "fs";
import * as nodeFs from "fs/promises";
import * as path from "path";

import { currentWriter, type WriterLockOptions } from "./checkoutWriterLock.js";
import {
  carryUncommittedState,
  defaultWorktreeFs,
  defaultWorktreeRoot,
  dirtyFiles,
  gitArgsFor,
  LOOP_BRANCH_PREFIX,
  normalizeRepoPath,
  refPart,
  runSetup,
  withPatchFile,
  type GitRunner,
  type ShellRunner,
  type WorktreeFs,
} from "./worktree.js";

/**
 * Worktrees that belong to a session (plans/multi-session.md, Design §4 and
 * row MS3a): a child that writes gets its own branch `continued/<slug>-<id>`
 * and checkout, each turn ends in a commit there, and the parent brings the
 * branch back with a three-way merge it can review. Loop mode's per-item
 * worktrees (`worktree.ts`) stay as they are; this module shares their
 * creation steps (uncommitted state, `.worktreeinclude`, setup commands
 * behind project trust) and adds merge by branch.
 *
 * Merge strategy. The merge is computed in the object store with
 * `git merge-tree --write-tree --merge-base=<baseline>`, ours being a
 * snapshot of the parent's current state (`git stash create`, which stores
 * nothing under `refs/`), theirs the branch tip. Only a clean result that
 * touches no file with uncommitted changes is written, with one
 * `git restore --source=<tree> --staged --worktree`, so it lands staged for
 * review on top of the parent's HEAD and nothing is committed unless asked.
 * `git merge --no-commit --no-ff` was not used: it would also bring in the
 * baseline commit (the parent's uncommitted state when the session started)
 * and refuse whenever one of those files is still uncommitted, it leaves
 * MERGE_HEAD so a second session cannot merge until the person concludes the
 * first, and on a conflict it writes markers into the person's files and
 * needs `git merge --abort`, which git documents as unable to always
 * reconstruct uncommitted changes. The cost: the person's eventual commit
 * has one parent, so whether a branch is merged is decided by content (does
 * a three-way merge of it into HEAD change anything), not by ancestry.
 *
 * Needs git 2.40 or newer (`merge-tree --merge-base`); older git gets a
 * refusal that says so, never a different merge.
 *
 * Every git call goes through an injected `GitExec` that reports the exit
 * code, because `merge-tree` answers a conflict with exit status 1 and its
 * file list on stdout. `gitRunnerOf` adapts it to Loop's `GitRunner`.
 */

/** The outcome of one git command: its exit code and both streams. */
export interface GitExecResult {
  code: number;
  stdout: string;
  stderr: string;
}

/**
 * Runs `git <args>` in `cwd` and resolves with the exit code and output,
 * non-zero codes included. Rejects only when git could not be run at all.
 */
export type GitExec = (args: string[], cwd: string) => Promise<GitExecResult>;

const MAX_BUFFER = 64 * 1024 * 1024;

/** The `GitExec` for a Node host: `git` on the PATH, long paths on Windows. */
export const execGit: GitExec = (args, cwd) =>
  new Promise((resolve, reject) => {
    execFile(
      "git",
      gitArgsFor(args),
      { cwd, maxBuffer: MAX_BUFFER, windowsHide: true },
      (error, stdout, stderr) => {
        const code = (error as { code?: unknown } | null)?.code;
        if (error && typeof code !== "number") {
          reject(error);
          return;
        }
        resolve({
          code: error ? (code as number) : 0,
          stdout: stdout.toString(),
          stderr: stderr.toString(),
        });
      },
    );
  });

/** Loop's runner shape over a `GitExec`: stdout, or a rejection with stderr. */
export function gitRunnerOf(exec: GitExec): GitRunner {
  return async (args, cwd) => {
    const result = await exec(args, cwd);
    if (result.code !== 0) {
      throw new Error(
        result.stderr.trim() ||
          `git ${args.join(" ")} exited with status ${result.code}`,
      );
    }
    return result.stdout;
  };
}

export type SessionWorktreeErrorCode =
  | "not-a-repository"
  | "unborn-head"
  | "operation-in-progress"
  | "branch-exists"
  | "folder-exists"
  | "not-a-session-branch"
  | "git-too-old"
  | "git-failed";

/** A refusal or failure of the service; `message` says what to do next. */
export class SessionWorktreeError extends Error {
  constructor(
    readonly code: SessionWorktreeErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "SessionWorktreeError";
  }
}

export interface SessionWorktreeDeps {
  git: GitExec;
  fs?: WorktreeFs;
  shell?: ShellRunner;
  /** The user's global folder (trust record, own `worktrees.json`, writer locks). */
  globalDir?: string;
  /** Told when the repository's setup commands were skipped. */
  notify?: (message: string) => void;
  /** For the writer check in `merge`; tests replace the liveness probe. */
  writerLock?: Pick<WriterLockOptions, "isProcessAlive">;
}

/** A session's worktree: the `workspace` metadata `{ kind, path, branch }` plus what merging needs. */
export interface SessionWorktree {
  kind: "worktree";
  path: string;
  branch: string;
  /** The baseline commit: the parent's HEAD plus its uncommitted state when the session started. */
  baseCommit: string;
  /** The parent checkout's top level. */
  repoRoot: string;
  sessionId: string;
  /** Set when the repository's setup commands were skipped because they are not trusted. */
  setupNotice?: string;
}

export const SESSION_BRANCH_PREFIX = "continued/";
/** The trailer that marks a session's baseline commit; merge finds the base by it. */
export const BASELINE_TRAILER = "Continued-Session-Baseline";
/** Written into the worktree's own admin folder (`.git/worktrees/<name>/`); git removes it with the worktree. */
export const SESSION_METADATA_FILE = "continued-session.json";
/** The committer used only when the repository has no `user.name` / `user.email` configured. */
export const FALLBACK_IDENTITY = {
  name: "Continued session",
  // `.invalid` is reserved (RFC 2606) and never resolves: clearly local, never someone's address.
  email: "session@continued.invalid",
};
export const MIN_GIT_VERSION: readonly [number, number] = [2, 40];

const IN_PROGRESS: { file: string; what: string; finish: string }[] = [
  {
    file: "MERGE_HEAD",
    what: "a merge",
    finish: "`git commit` to finish it or `git merge --abort` to cancel it",
  },
  {
    file: "rebase-merge",
    what: "a rebase",
    finish: "`git rebase --continue` or `git rebase --abort`",
  },
  {
    file: "rebase-apply",
    what: "a rebase or `git am`",
    finish: "`git rebase --continue` / `git am --continue`, or `--abort`",
  },
  {
    file: "CHERRY_PICK_HEAD",
    what: "a cherry-pick",
    finish: "`git cherry-pick --continue` or `git cherry-pick --abort`",
  },
  {
    file: "REVERT_HEAD",
    what: "a revert",
    finish: "`git revert --continue` or `git revert --abort`",
  },
];

function caseInsensitiveFs(): boolean {
  return process.platform === "win32" || process.platform === "darwin";
}

function pathKey(p: string): string {
  const n = normalizeRepoPath(p);
  return caseInsensitiveFs() ? n.toLowerCase() : n;
}

async function mustGit(
  deps: SessionWorktreeDeps,
  args: string[],
  cwd: string,
): Promise<string> {
  const result = await deps.git(args, cwd);
  if (result.code !== 0) {
    throw new SessionWorktreeError(
      "git-failed",
      `git ${args.join(" ")} failed in ${cwd}: ${result.stderr.trim() || `exit status ${result.code}`}`,
    );
  }
  return result.stdout;
}

const versionCache = new WeakMap<
  GitExec,
  Promise<[number, number] | undefined>
>();

/** `git version` as [major, minor]; undefined when it cannot be read. */
export async function gitVersion(
  deps: Pick<SessionWorktreeDeps, "git">,
  cwd: string,
): Promise<[number, number] | undefined> {
  let cached = versionCache.get(deps.git);
  if (!cached) {
    cached = deps.git(["version"], cwd).then((r) => {
      const m = /git version (\d+)\.(\d+)/.exec(r.stdout);
      return m ? [Number(m[1]), Number(m[2])] : undefined;
    });
    versionCache.set(deps.git, cached);
  }
  return cached;
}

async function gitTooOld(
  deps: SessionWorktreeDeps,
  cwd: string,
): Promise<string | undefined> {
  const v = await gitVersion(deps, cwd);
  const [maj, min] = MIN_GIT_VERSION;
  if (v && (v[0] > maj || (v[0] === maj && v[1] >= min))) {
    return undefined;
  }
  return `Merging a session's branch needs git ${maj}.${min} or newer (for \`git merge-tree --merge-base\`); this git is ${v ? `${v[0]}.${v[1]}` : "of an unknown version"}. Update git, or merge the branch by hand.`;
}

/** The checkout's top level and HEAD, or a typed refusal. */
async function inspectCheckout(
  deps: SessionWorktreeDeps,
  dir: string,
): Promise<{ top: string; head: string }> {
  const fs = deps.fs ?? defaultWorktreeFs;
  const resolved = path.resolve(dir);
  if (!(await fs.exists(resolved))) {
    throw new SessionWorktreeError(
      "not-a-repository",
      `${resolved} does not exist, so it has no git repository to make a worktree from. Check the folder the session was started in.`,
    );
  }
  const args = ["rev-parse", "--show-toplevel"];
  for (const s of IN_PROGRESS) {
    args.push("--git-path", s.file);
  }
  const probe = await deps.git(args, resolved);
  if (probe.code !== 0) {
    throw new SessionWorktreeError(
      "not-a-repository",
      `${resolved} is not inside a git repository (or is a bare one), so a session there cannot get a worktree. Run \`git init\` and make a first commit there, or start the session without a worktree.`,
    );
  }
  const lines = probe.stdout.split(/\r?\n/).filter((l) => l !== "");
  const top = path.resolve(lines[0]);
  for (let i = 0; i < IN_PROGRESS.length; i++) {
    const p = lines[i + 1];
    if (p && (await fs.exists(path.resolve(resolved, p)))) {
      const s = IN_PROGRESS[i];
      throw new SessionWorktreeError(
        "operation-in-progress",
        `${s.what[0].toUpperCase()}${s.what.slice(1)} is in progress in ${top}. Run ${s.finish}, then start again.`,
      );
    }
  }
  const head = await deps.git(
    ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"],
    top,
  );
  if (head.code !== 0) {
    throw new SessionWorktreeError(
      "unborn-head",
      `${top} has no commit yet (HEAD is unborn), and a worktree branches from a commit. Make a first commit there, then start again.`,
    );
  }
  return { top, head: head.stdout.trim() };
}

/** The first 8 letters and digits of the session id, lower case. */
export function shortSessionId(sessionId: string): string {
  return (
    sessionId
      .replace(/[^A-Za-z0-9]/g, "")
      .slice(0, 8)
      .toLowerCase() || "session"
  );
}

/**
 * `continued/<slug>-<short id>`. A slug that would fall in Loop's
 * `continued/loop-` namespace gets a `session-` prefix, so the two kinds
 * never share a name.
 */
export function sessionBranchName(slug: string, sessionId: string): string {
  let s =
    slug.trim() === ""
      ? "session"
      : refPart(slug)
          .slice(0, 40)
          .replace(/\.lock$/i, "")
          .replace(/[-.]+$/, "") || "session";
  // Lower case: loose refs live in files, and Windows and macOS fold case.
  if (
    `${SESSION_BRANCH_PREFIX}${s}-`.toLowerCase().startsWith(LOOP_BRANCH_PREFIX)
  ) {
    s = `session-${s}`;
  }
  return `${SESSION_BRANCH_PREFIX}${s}-${shortSessionId(sessionId)}`;
}

/** True for a branch this module could have made (and not one of Loop's). */
export function isSessionBranch(branch: string): boolean {
  return (
    branch.startsWith(SESSION_BRANCH_PREFIX) &&
    !branch.toLowerCase().startsWith(LOOP_BRANCH_PREFIX)
  );
}

/** `-c user.name=… -c user.email=…` for whichever of the two the repository does not configure. */
async function identityArgs(
  deps: SessionWorktreeDeps,
  cwd: string,
): Promise<string[]> {
  const out = await deps.git(
    ["config", "--get-regexp", "^user\\.(name|email)$"],
    cwd,
  );
  const set = new Set(
    out.stdout
      .split(/\r?\n/)
      .map((l) => l.split(" ")[0]?.toLowerCase())
      .filter((k) => k),
  );
  const args: string[] = [];
  if (!set.has("user.name")) {
    args.push("-c", `user.name=${FALLBACK_IDENTITY.name}`);
  }
  if (!set.has("user.email")) {
    args.push("-c", `user.email=${FALLBACK_IDENTITY.email}`);
  }
  return args;
}

/**
 * A commit in a session worktree. As Loop's baseline: `--no-verify` (the
 * repository's pre-commit and commit-msg hooks do not run; post-commit and
 * reference-transaction hooks still do, as for Loop) and no signing.
 */
async function internalCommit(
  deps: SessionWorktreeDeps,
  dir: string,
  message: string,
  allowEmpty: boolean,
): Promise<string> {
  const identity = await identityArgs(deps, dir);
  await mustGit(
    deps,
    [
      ...identity,
      "-c",
      "commit.gpgsign=false",
      "commit",
      ...(allowEmpty ? ["--allow-empty"] : []),
      "--no-verify",
      "-q",
      "-m",
      message,
    ],
    dir,
  );
  return (await mustGit(deps, ["rev-parse", "HEAD"], dir)).trim();
}

/** The worktree's admin folder, read from its `.git` file (no git call). */
async function adminDir(worktree: string): Promise<string | undefined> {
  try {
    const content = await nodeFs.readFile(path.join(worktree, ".git"), "utf8");
    const m = /^gitdir:\s*(.+?)\s*$/m.exec(content);
    return m ? path.resolve(worktree, m[1]) : undefined;
  } catch {
    return undefined;
  }
}

interface SessionMetadata {
  sessionId: string;
  branch: string;
  baseCommit: string;
  repoRoot: string;
  createdAt: number;
}

async function readMetadata(
  worktree: string,
): Promise<(SessionMetadata & { admin: string }) | undefined> {
  const admin = await adminDir(worktree);
  if (!admin) {
    return undefined;
  }
  try {
    const parsed = JSON.parse(
      await nodeFs.readFile(path.join(admin, SESSION_METADATA_FILE), "utf8"),
    ) as SessionMetadata;
    return typeof parsed.branch === "string" ? { ...parsed, admin } : undefined;
  } catch {
    return undefined;
  }
}

export interface CreateSessionWorktreeOptions {
  /** The parent checkout (any folder inside it). */
  repoRoot: string;
  sessionId: string;
  /** A short name for the work; part of the branch and folder names. */
  slug: string;
  /** Where worktrees live; `<global dir>/worktrees` by default, as for Loop. */
  root?: string;
}

/**
 * A worktree for a session: a new branch from the parent's HEAD, the
 * parent's uncommitted and untracked state carried over as Loop does, a
 * baseline commit, then the setup commands behind project trust. Refuses a
 * folder that is not a repository, an unborn HEAD and a merge, rebase,
 * cherry-pick or revert in progress. A failure after the worktree exists
 * removes it again before the error is rethrown.
 */
export async function createSessionWorktree(
  options: CreateSessionWorktreeOptions,
  deps: SessionWorktreeDeps,
): Promise<SessionWorktree> {
  const fs = deps.fs ?? defaultWorktreeFs;
  const runner = gitRunnerOf(deps.git);
  const { top, head } = await inspectCheckout(deps, options.repoRoot);
  const branch = sessionBranchName(options.slug, options.sessionId);
  const root = options.root ?? defaultWorktreeRoot();
  const dir = path.join(
    root,
    path.basename(top),
    branch.slice(SESSION_BRANCH_PREFIX.length),
  );

  const exists = await deps.git(
    ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`],
    top,
  );
  if (exists.code === 0) {
    const where = (await listSessionWorktreesOf(top, deps)).find(
      (w) => w.branch === branch,
    );
    throw new SessionWorktreeError(
      "branch-exists",
      `The branch ${branch} already exists in ${top}${where ? `, checked out at ${where.path}` : ""}: session ${options.sessionId} has a worktree already. Open that one, or discard it before making a new one.`,
    );
  }
  if (await fs.exists(dir)) {
    throw new SessionWorktreeError(
      "folder-exists",
      `${dir} already exists and is not the worktree of ${branch}. Move or delete that folder, then create the worktree again.`,
    );
  }

  await fs.mkdir(path.dirname(dir));
  await mustGit(deps, ["worktree", "add", "-q", "-b", branch, dir, head], top);
  try {
    await carryUncommittedState(top, dir, { git: runner, fs });
    await mustGit(deps, ["add", "-A"], dir);
    const baseCommit = await internalCommit(
      deps,
      dir,
      `session: baseline for ${options.sessionId} (HEAD plus the uncommitted state of ${path.basename(top)})\n\n${BASELINE_TRAILER}: ${options.sessionId}`,
      true,
    );
    const admin = await adminDir(dir);
    if (admin) {
      const metadata: SessionMetadata = {
        sessionId: options.sessionId,
        branch,
        baseCommit,
        repoRoot: top,
        createdAt: Date.now(),
      };
      await fs.writeFile(
        path.join(admin, SESSION_METADATA_FILE),
        JSON.stringify(metadata, null, 2),
      );
    }
    const setupNotice = await runSetup(
      {
        git: runner,
        fs,
        shell: deps.shell,
        globalDir: deps.globalDir,
        notify: deps.notify,
      },
      top,
      dir,
    );
    const info: SessionWorktree = {
      kind: "worktree",
      path: dir,
      branch,
      baseCommit,
      repoRoot: top,
      sessionId: options.sessionId,
    };
    return setupNotice ? { ...info, setupNotice } : info;
  } catch (e) {
    await deps
      .git(["worktree", "remove", "--force", dir], top)
      .catch(() => undefined);
    await deps.git(["worktree", "prune"], top).catch(() => undefined);
    await deps.git(["branch", "-D", branch], top).catch(() => undefined);
    throw e;
  }
}

export type CommitTurnResult =
  | { committed: true; commit: string; files: string[] }
  | { committed: false; reason: "nothing-changed"; message: string };

/**
 * Commits everything changed in the worktree at the end of a turn (new and
 * deleted files included). Nothing changed is a result, not an error.
 * The committer is the repository's configured identity; `FALLBACK_IDENTITY`
 * fills in only what is not configured.
 */
export async function commitTurn(
  options: { worktree: Pick<SessionWorktree, "path">; message: string },
  deps: SessionWorktreeDeps,
): Promise<CommitTurnResult> {
  const dir = options.worktree.path;
  await mustGit(deps, ["add", "-A"], dir);
  const staged = (
    await mustGit(
      deps,
      ["diff", "--cached", "--name-only", "--no-renames", "-z"],
      dir,
    )
  )
    .split("\0")
    .filter((f) => f !== "");
  if (staged.length === 0) {
    return {
      committed: false,
      reason: "nothing-changed",
      message: `Nothing changed in ${dir} since its last commit, so no commit was made.`,
    };
  }
  const message = options.message.trim() || "session: end of turn";
  const commit = await internalCommit(deps, dir, message, false);
  return { committed: true, commit, files: staged.map(normalizeRepoPath) };
}

/** The base of a session branch: its newest baseline commit, found by the trailer. */
async function findBaseline(
  deps: SessionWorktreeDeps,
  top: string,
  tip: string,
): Promise<string | undefined> {
  const out = await deps.git(
    [
      "log",
      "-1",
      "--first-parent",
      "--format=%H",
      "--fixed-strings",
      `--grep=${BASELINE_TRAILER}: `,
      tip,
    ],
    top,
  );
  const sha = out.code === 0 ? out.stdout.trim() : "";
  return sha === "" ? undefined : sha;
}

async function resolveBranch(
  deps: SessionWorktreeDeps,
  top: string,
  branch: string,
): Promise<string | undefined> {
  const out = await deps.git(
    ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}^{commit}`],
    top,
  );
  return out.code === 0 ? out.stdout.trim() : undefined;
}

interface MergeTreeResult {
  clean: boolean;
  tree: string;
  conflicts: string[];
}

/** `git merge-tree --write-tree` with an explicit base; exit 1 is a conflict, not a failure. */
async function mergeTree(
  deps: SessionWorktreeDeps,
  top: string,
  base: string,
  ours: string,
  theirs: string,
): Promise<MergeTreeResult> {
  const result = await deps.git(
    [
      "merge-tree",
      "--write-tree",
      "--no-messages",
      "--name-only",
      "-z",
      `--merge-base=${base}`,
      ours,
      theirs,
    ],
    top,
  );
  if (result.code !== 0 && result.code !== 1) {
    throw new SessionWorktreeError(
      "git-failed",
      `git merge-tree failed in ${top}: ${result.stderr.trim() || `exit status ${result.code}`}`,
    );
  }
  const parts = result.stdout.split("\0");
  const tree = (parts[0] ?? "").trim();
  const conflicts: string[] = [];
  for (let i = 1; i < parts.length && parts[i] !== ""; i++) {
    const p = normalizeRepoPath(parts[i]);
    if (!conflicts.includes(p)) {
      conflicts.push(p);
    }
  }
  return { clean: result.code === 0, tree, conflicts };
}

/** Whether the branch's changes since its base are all in `ours` already. */
async function changesContainedIn(
  deps: SessionWorktreeDeps,
  top: string,
  base: string,
  tip: string,
  ours: string,
): Promise<boolean> {
  if (base === tip) {
    return true;
  }
  const merged = await mergeTree(deps, top, base, ours, tip);
  if (!merged.clean) {
    return false;
  }
  const oursTree = (
    await mustGit(deps, ["rev-parse", `${ours}^{tree}`], top)
  ).trim();
  return merged.tree === oursTree;
}

export interface FileStat {
  path: string;
  /** Null for a binary file. */
  insertions: number | null;
  deletions: number | null;
}

export interface SessionWorktreeSummary {
  branch: string;
  baseCommit: string;
  /** The branch tip. */
  head: string;
  /** Committed changes since the baseline. */
  files: FileStat[];
  filesChanged: number;
  insertions: number;
  deletions: number;
  /** Commits on the branch after the baseline. */
  commitsAhead: number;
  /** Files changed in the worktree and not committed yet. */
  uncommittedFiles: string[];
  /** The parent checkout's HEAD the next field is measured against. */
  parentHead: string;
  /** True when merging the branch into the parent's HEAD would still change something. */
  unmerged: boolean;
}

function parseNumstat(out: string): FileStat[] {
  const stats: FileStat[] = [];
  for (const entry of out.split("\0")) {
    const m = /^(-|\d+)\t(-|\d+)\t([\s\S]+)$/.exec(entry.replace(/^\n/, ""));
    if (m) {
      stats.push({
        path: normalizeRepoPath(m[3]),
        insertions: m[1] === "-" ? null : Number(m[1]),
        deletions: m[2] === "-" ? null : Number(m[2]),
      });
    }
  }
  return stats;
}

/**
 * What the session has done: the files, lines and commits since its
 * baseline, what is not committed yet, and whether the parent's HEAD still
 * lacks some of it.
 */
export async function summarizeSessionWorktree(
  options: {
    worktree: Pick<
      SessionWorktree,
      "path" | "branch" | "baseCommit" | "repoRoot"
    >;
  },
  deps: SessionWorktreeDeps,
): Promise<SessionWorktreeSummary> {
  const { worktree } = options;
  const top = worktree.repoRoot;
  const tip = await resolveBranch(deps, top, worktree.branch);
  if (!tip) {
    throw new SessionWorktreeError(
      "not-a-session-branch",
      `The branch ${worktree.branch} does not exist in ${top}; the session's worktree was discarded already.`,
    );
  }
  const base = worktree.baseCommit;
  const [numstat, count, parentHead] = await Promise.all([
    mustGit(deps, ["diff", "--numstat", "--no-renames", "-z", base, tip], top),
    mustGit(deps, ["rev-list", "--count", `${base}..${tip}`], top),
    mustGit(deps, ["rev-parse", "HEAD"], top),
  ]);
  const files = parseNumstat(numstat);
  const fs = deps.fs ?? defaultWorktreeFs;
  const uncommittedFiles = (await fs.exists(worktree.path))
    ? await dirtyFiles(worktree.path, { git: gitRunnerOf(deps.git) })
    : [];
  const tooOld = await gitTooOld(deps, top);
  if (tooOld) {
    throw new SessionWorktreeError("git-too-old", tooOld);
  }
  const unmerged = !(await changesContainedIn(
    deps,
    top,
    base,
    tip,
    parentHead.trim(),
  ));
  return {
    branch: worktree.branch,
    baseCommit: base,
    head: tip,
    files,
    filesChanged: files.length,
    insertions: files.reduce((n, f) => n + (f.insertions ?? 0), 0),
    deletions: files.reduce((n, f) => n + (f.deletions ?? 0), 0),
    commitsAhead: Number(count.trim()) || 0,
    uncommittedFiles,
    parentHead: parentHead.trim(),
    unmerged,
  };
}

export type MergeRefusalReason =
  | SessionWorktreeErrorCode
  | "no-such-branch"
  | "worktree-uncommitted"
  | "writer-busy"
  | "staged-changes"
  | "apply-failed";

export type MergePreview =
  | {
      status: "clean";
      /** Files the merge would change in the parent checkout. */
      files: string[];
      /** Of those, files with uncommitted changes in the parent: a merge would refuse them. */
      dirtyFiles: string[];
    }
  | {
      status: "conflict";
      conflicts: string[];
      files: string[];
      dirtyFiles: string[];
    }
  | { status: "nothing-to-merge"; message: string }
  | { status: "refused"; reason: MergeRefusalReason; message: string };

interface MergePlan {
  top: string;
  tip: string;
  base: string;
  ours: string;
  merged: MergeTreeResult;
  files: string[];
  dirty: string[];
}

function refusalOf(e: unknown): {
  status: "refused";
  reason: MergeRefusalReason;
  message: string;
} {
  if (e instanceof SessionWorktreeError) {
    return { status: "refused", reason: e.code, message: e.message };
  }
  throw e;
}

/** The merge computed in the object store; nothing in the parent is changed. */
async function planMerge(
  repoRoot: string,
  branch: string,
  deps: SessionWorktreeDeps,
): Promise<
  MergePlan | Exclude<MergePreview, { status: "clean" | "conflict" }>
> {
  try {
    const { top } = await inspectCheckout(deps, repoRoot);
    const tooOld = await gitTooOld(deps, top);
    if (tooOld) {
      return { status: "refused", reason: "git-too-old", message: tooOld };
    }
    const tip = await resolveBranch(deps, top, branch);
    if (!tip) {
      return {
        status: "refused",
        reason: "no-such-branch",
        message: `There is no branch ${branch} in ${top}. List the session worktrees to find the right one.`,
      };
    }
    const base = await findBaseline(deps, top, tip);
    if (!base) {
      return {
        status: "refused",
        reason: "not-a-session-branch",
        message: `${branch} has no session baseline commit (${BASELINE_TRAILER}), so it was not made by a session worktree. Merge it with git yourself.`,
      };
    }
    if (base === tip) {
      return {
        status: "nothing-to-merge",
        message: `${branch} has no commits after its baseline: the session has not committed any change.`,
      };
    }
    // The parent's state as it is now, tracked changes included; nothing is
    // stored under refs/ (unlike `git stash push`).
    const stash = (await mustGit(deps, ["stash", "create"], top)).trim();
    const ours =
      stash === ""
        ? (await mustGit(deps, ["rev-parse", "HEAD"], top)).trim()
        : stash;
    const merged = await mergeTree(deps, top, base, ours, tip);
    const nameStatus = (
      await mustGit(
        deps,
        ["diff", "--name-status", "--no-renames", "-z", ours, merged.tree],
        top,
      )
    ).split("\0");
    const files: string[] = [];
    const added: string[] = [];
    for (let i = 0; i + 1 < nameStatus.length; i += 2) {
      const status = nameStatus[i];
      const file = normalizeRepoPath(nameStatus[i + 1]);
      if (status === "") {
        break;
      }
      files.push(file);
      if (status.startsWith("A")) {
        added.push(file);
      }
    }
    if (merged.clean && files.length === 0) {
      return {
        status: "nothing-to-merge",
        message: `Everything ${branch} changed is in ${top} already.`,
      };
    }
    const dirtyNow = new Set(
      (await dirtyFiles(top, { git: gitRunnerOf(deps.git) })).map(pathKey),
    );
    const fs = deps.fs ?? defaultWorktreeFs;
    const dirty: string[] = [];
    for (const f of files) {
      if (dirtyNow.has(pathKey(f))) {
        dirty.push(f);
      } else if (
        added.includes(f) &&
        (await fs.exists(path.join(top, ...f.split("/"))))
      ) {
        // An ignored file (or one differing only in case) is in the way.
        dirty.push(f);
      }
    }
    return { top, tip, base, ours, merged, files, dirty };
  } catch (e) {
    return refusalOf(e);
  }
}

function isPlan(p: unknown): p is MergePlan {
  return typeof (p as MergePlan).tip === "string";
}

/**
 * Whether merging `branch` into the parent checkout would be clean, which
 * files it would change, which of those have uncommitted changes, and the
 * conflicted files when it is not clean. Changes nothing in the parent's
 * working tree or index (`git stash create` may refresh the index's stat
 * cache, as `git status` does).
 */
export async function mergePreview(
  options: { repoRoot: string; branch: string },
  deps: SessionWorktreeDeps,
): Promise<MergePreview> {
  const plan = await planMerge(options.repoRoot, options.branch, deps);
  if (!isPlan(plan)) {
    return plan;
  }
  return plan.merged.clean
    ? { status: "clean", files: plan.files, dirtyFiles: plan.dirty }
    : {
        status: "conflict",
        conflicts: plan.merged.conflicts,
        files: plan.files,
        dirtyFiles: plan.dirty,
      };
}

export type MergeMode = "stage" | "commit";

export type MergeResult =
  | {
      status: "merged";
      /** The files changed in the parent checkout, staged. */
      files: string[];
      /** The branch tip that was merged. */
      tip: string;
      committed: boolean;
      /** The commit made on the person's branch, in mode `commit`. */
      commit?: string;
      /** Why the commit was not made, in mode `commit` (a hook refused, no identity...). */
      commitError?: string;
    }
  | { status: "conflict"; files: string[]; message: string }
  | { status: "dirty"; files: string[]; message: string }
  | { status: "nothing-to-merge"; message: string }
  | { status: "refused"; reason: MergeRefusalReason; message: string };

function listText(files: string[], max = 10): string {
  return files.length <= max
    ? files.join(", ")
    : `${files.slice(0, max).join(", ")} and ${files.length - max} more`;
}

/**
 * Brings a session's branch into the parent checkout as one staged change
 * for review: a three-way merge from the session's baseline onto the
 * parent's current state. Refuses, changing nothing, when a file it would
 * change has uncommitted changes, when it conflicts, when the session's
 * worktree has changes not committed yet, or when another live session
 * holds the parent checkout. Mode `stage` (the default) never commits;
 * `commit` commits the staged result on the person's branch with their own
 * identity and hooks, and only when nothing else was staged. Never pushes.
 */
export async function mergeSessionBranch(
  options: {
    repoRoot: string;
    branch: string;
    mode?: MergeMode;
    /** The session doing the merge; another live writer of the checkout refuses it. */
    asSession?: string;
    /** The commit message in mode `commit`. */
    message?: string;
  },
  deps: SessionWorktreeDeps,
): Promise<MergeResult> {
  const mode = options.mode ?? "stage";
  const plan = await planMerge(options.repoRoot, options.branch, deps);
  if (!isPlan(plan)) {
    return plan;
  }
  const { top, merged, files } = plan;
  if (!merged.clean) {
    return {
      status: "conflict",
      files: merged.conflicts,
      message: `Merging ${options.branch} into ${top} conflicts in ${listText(merged.conflicts)}. Nothing was changed. Resolve it in the session's worktree (merge the parent's changes there) or edit the files here yourself.`,
    };
  }
  if (plan.dirty.length > 0) {
    return {
      status: "dirty",
      files: plan.dirty,
      message: `The merge would change files that have uncommitted changes in ${top}: ${listText(plan.dirty)}. Nothing was changed. Commit or set those changes aside first, then merge.`,
    };
  }
  try {
    const worktree = (await listSessionWorktreesOf(top, deps)).find(
      (w) => w.branch === options.branch,
    );
    const fs = deps.fs ?? defaultWorktreeFs;
    if (worktree && (await fs.exists(worktree.path))) {
      const pending = await dirtyFiles(worktree.path, {
        git: gitRunnerOf(deps.git),
      });
      if (pending.length > 0) {
        return {
          status: "refused",
          reason: "worktree-uncommitted",
          message: `The session's worktree ${worktree.path} has changes not committed yet (${listText(pending)}). Commit the turn first, so the merge carries all of it.`,
        };
      }
    }
    const writer = currentWriter(
      { checkout: top },
      { globalDir: deps.globalDir, ...deps.writerLock },
    );
    if (writer && !writer.stale && writer.sessionId !== options.asSession) {
      return {
        status: "refused",
        reason: "writer-busy",
        message: `Session ${writer.sessionId} is writing in ${top} now. Merge from that session, or after it has finished.`,
      };
    }
    if (mode === "commit") {
      const staged = await deps.git(["diff", "--cached", "--quiet"], top);
      if (staged.code !== 0) {
        return {
          status: "refused",
          reason: "staged-changes",
          message: `${top} has staged changes that a commit would sweep in. Commit or unstage them, or merge without committing.`,
        };
      }
    }
    // The person may have saved a file since the plan: check once more.
    const dirtyNow = new Set(
      (await dirtyFiles(top, { git: gitRunnerOf(deps.git) })).map(pathKey),
    );
    const late = files.filter((f) => dirtyNow.has(pathKey(f)));
    if (late.length > 0) {
      return {
        status: "dirty",
        files: late,
        message: `The merge would change files that have uncommitted changes in ${top}: ${listText(late)}. Nothing was changed. Commit or set those changes aside first, then merge.`,
      };
    }
    const restore = (source: string) =>
      withPatchFile(fs, files.join("\0") + "\0", (list) =>
        deps.git(
          [
            "--literal-pathspecs",
            "restore",
            `--source=${source}`,
            "--staged",
            "--worktree",
            `--pathspec-from-file=${list}`,
            "--pathspec-file-nul",
          ],
          top,
        ),
      );
    const applied = await restore(merged.tree);
    if (applied.code !== 0) {
      // The files were clean before, so HEAD's version is what they held.
      const back = await restore("HEAD");
      return {
        status: "refused",
        reason: "apply-failed",
        message: `Writing the merge into ${top} failed: ${applied.stderr.trim()}. ${back.code === 0 ? "The files were put back as they were." : `Putting them back failed too (${back.stderr.trim()}); check \`git status\` in ${top} for ${listText(files)}.`} A program may hold one of the files open; close it before merging.`,
      };
    }
    if (mode !== "commit") {
      return { status: "merged", files, tip: plan.tip, committed: false };
    }
    const commitMessage =
      options.message?.trim() || `Merge session branch ${options.branch}`;
    const done = await deps.git(["commit", "-q", "-m", commitMessage], top);
    if (done.code !== 0) {
      return {
        status: "merged",
        files,
        tip: plan.tip,
        committed: false,
        commitError: `${done.stderr.trim() || done.stdout.trim()} The merge is staged in ${top}; commit it yourself once that is fixed.`,
      };
    }
    const commit = (await mustGit(deps, ["rev-parse", "HEAD"], top)).trim();
    return { status: "merged", files, tip: plan.tip, committed: true, commit };
  } catch (e) {
    return refusalOf(e);
  }
}

export type DiscardResult =
  | {
      status: "discarded";
      path: string;
      branch: string;
      branchDeleted: boolean;
      message?: string;
    }
  | {
      status: "refused";
      reason: "unmerged" | "uncommitted";
      commits: number;
      files: string[];
      message: string;
    }
  | { status: "locked"; path: string; branch: string; message: string };

/**
 * Removes the session's worktree and deletes its branch. Without `force` it
 * refuses when the worktree has uncommitted changes or the branch has
 * changes the parent's HEAD lacks, and says how many commits. When the
 * folder cannot be removed (a file held open on Windows), the branch is
 * kept and the answer says so.
 */
export async function discardSessionWorktree(
  options: {
    worktree: Pick<SessionWorktree, "path" | "branch" | "repoRoot">;
    force?: boolean;
    /** The worktrees root (`<global dir>/worktrees` by default): leftovers are only removed inside it. */
    root?: string;
  },
  deps: SessionWorktreeDeps,
): Promise<DiscardResult> {
  const { worktree } = options;
  const fs = deps.fs ?? defaultWorktreeFs;
  if (!isSessionBranch(worktree.branch)) {
    throw new SessionWorktreeError(
      "not-a-session-branch",
      `${worktree.branch} is not a session branch (continued/<slug>-<id>, not continued/loop-*); it is left alone.`,
    );
  }
  const top =
    (await inspectCheckoutLoose(deps, worktree.repoRoot)) ?? worktree.repoRoot;
  if (
    path.resolve(worktree.path).toLowerCase() ===
    path.resolve(top).toLowerCase()
  ) {
    throw new SessionWorktreeError(
      "not-a-session-branch",
      `${worktree.path} is the parent checkout itself, not a session worktree; nothing was removed.`,
    );
  }
  const tip = await resolveBranch(deps, top, worktree.branch);
  const present = await fs.exists(worktree.path);

  if (!options.force) {
    // A folder without its `.git` file is what a half-finished removal left.
    const pending =
      present && (await fs.exists(path.join(worktree.path, ".git")))
        ? await dirtyFiles(worktree.path, { git: gitRunnerOf(deps.git) })
        : [];
    if (pending.length > 0) {
      return {
        status: "refused",
        reason: "uncommitted",
        commits: 0,
        files: pending,
        message: `${worktree.path} has ${pending.length} file${pending.length === 1 ? "" : "s"} changed and not committed (${listText(pending)}). Commit the turn and merge it, or discard on purpose with force to lose them.`,
      };
    }
    if (tip) {
      const base = await findBaseline(deps, top, tip);
      if (base && base !== tip) {
        const tooOld = await gitTooOld(deps, top);
        if (tooOld) {
          throw new SessionWorktreeError("git-too-old", tooOld);
        }
        const head = (await mustGit(deps, ["rev-parse", "HEAD"], top)).trim();
        if (!(await changesContainedIn(deps, top, base, tip, head))) {
          const commits =
            Number(
              (
                await mustGit(
                  deps,
                  ["rev-list", "--count", `${base}..${tip}`],
                  top,
                )
              ).trim(),
            ) || 0;
          return {
            status: "refused",
            reason: "unmerged",
            commits,
            files: [],
            message: `${worktree.branch} has ${commits} commit${commits === 1 ? "" : "s"} whose changes are not in the HEAD of ${top}. Merge the branch first (and commit the merge), or discard it on purpose with force to drop ${commits === 1 ? "it" : "them"}.`,
          };
        }
      }
    }
  }

  const lockedResult = (why: string): DiscardResult => ({
    status: "locked",
    path: worktree.path,
    branch: worktree.branch,
    message: `${worktree.path} could not be removed (${why}). A program probably has a file or folder there open: an editor, a terminal or a build. Close it, then discard again. The branch ${worktree.branch} was kept, so no commit is lost.`,
  });
  let leftover: string | undefined;
  if (present) {
    const registered = (await registeredWorktrees(deps, top)).has(
      pathKey(path.resolve(worktree.path)),
    );
    if (registered) {
      const removed = await deps.git(
        ["worktree", "remove", "--force", worktree.path],
        top,
      );
      if (
        removed.code !== 0 &&
        (await fs.exists(path.join(worktree.path, ".git")))
      ) {
        return lockedResult(
          removed.stderr.trim() || `exit status ${removed.code}`,
        );
      }
    }
    if (await fs.exists(worktree.path)) {
      // What a removal that got half way leaves: git deletes the `.git` file
      // and unregisters the worktree even when a held file stops it. Such a
      // folder, inside the worktrees root and without `.git`, is removed
      // here, never following a link or junction out of it. Any other folder
      // is not ours to delete.
      const root = path.resolve(options.root ?? defaultWorktreeRoot());
      const inside = pathKey(path.resolve(worktree.path)).startsWith(
        pathKey(root) + "/",
      );
      if (
        (registered || inside) &&
        !(await fs.exists(path.join(worktree.path, ".git")))
      ) {
        await deps.git(["worktree", "prune"], top);
        try {
          await removeTreeNoFollow(worktree.path);
        } catch (e) {
          return lockedResult((e as Error).message);
        }
      } else {
        leftover = `${worktree.path} is not a registered worktree of ${top}, so it was left in place; delete it yourself if it is not needed.`;
      }
    }
  }
  await deps.git(["worktree", "prune"], top);
  if (!tip) {
    return {
      status: "discarded",
      path: worktree.path,
      branch: worktree.branch,
      branchDeleted: false,
      ...(leftover ? { message: leftover } : {}),
    };
  }
  const deleted = await deps.git(["branch", "-D", worktree.branch], top);
  return deleted.code === 0
    ? {
        status: "discarded",
        path: worktree.path,
        branch: worktree.branch,
        branchDeleted: true,
        ...(leftover ? { message: leftover } : {}),
      }
    : {
        status: "discarded",
        path: worktree.path,
        branch: worktree.branch,
        branchDeleted: false,
        message: `The worktree was removed but the branch ${worktree.branch} was not deleted: ${deleted.stderr.trim()}. Delete it with \`git branch -D ${worktree.branch}\` in ${top}.`,
      };
}

/** The worktree folders registered in the repository, as `pathKey`s. */
async function registeredWorktrees(
  deps: SessionWorktreeDeps,
  top: string,
): Promise<Set<string>> {
  const out = await mustGit(deps, ["worktree", "list", "--porcelain"], top);
  const found = new Set<string>();
  for (const line of out.split(/\r?\n/)) {
    if (line.startsWith("worktree ")) {
      found.add(pathKey(path.resolve(line.slice("worktree ".length))));
    }
  }
  return found;
}

/**
 * Deletes a folder bottom-up. A symbolic link or a Windows junction is
 * removed as a link (unlink, or rmdir for a directory link) and never
 * entered, so nothing outside the folder is deleted through it.
 */
export async function removeTreeNoFollow(dir: string): Promise<void> {
  const stat = await nodeFs.lstat(dir).catch(() => undefined);
  if (!stat) {
    return;
  }
  if (stat.isSymbolicLink()) {
    await nodeFs.unlink(dir).catch(() => nodeFs.rmdir(dir));
    return;
  }
  if (!stat.isDirectory()) {
    await nodeFs.unlink(dir);
    return;
  }
  for (const entry of await nodeFs.readdir(dir)) {
    await removeTreeNoFollow(path.join(dir, entry));
  }
  await nodeFs.rmdir(dir);
}

/** The top level, or undefined when the folder is gone or not a repository. */
async function inspectCheckoutLoose(
  deps: SessionWorktreeDeps,
  dir: string,
): Promise<string | undefined> {
  const out = await deps
    .git(["rev-parse", "--show-toplevel"], path.resolve(dir))
    .catch(() => undefined);
  return out && out.code === 0 ? path.resolve(out.stdout.trim()) : undefined;
}

export interface ListedSessionWorktree {
  path: string;
  branch: string;
  sessionId: string;
  baseCommit: string;
  repoRoot: string;
  createdAt: number;
}

/** The session worktrees registered in one repository (those with session metadata). */
export async function listSessionWorktreesOf(
  repoRoot: string,
  deps: Pick<SessionWorktreeDeps, "git">,
): Promise<ListedSessionWorktree[]> {
  const out = await deps.git(["worktree", "list", "--porcelain"], repoRoot);
  if (out.code !== 0) {
    return [];
  }
  const found: ListedSessionWorktree[] = [];
  for (const block of out.stdout.split(/\r?\n\r?\n/)) {
    const line = block.split(/\r?\n/).find((l) => l.startsWith("worktree "));
    if (!line) {
      continue;
    }
    const wtPath = path.resolve(line.slice("worktree ".length));
    const meta = await readMetadata(wtPath);
    if (meta && isSessionBranch(meta.branch)) {
      found.push({
        path: wtPath,
        branch: meta.branch,
        sessionId: meta.sessionId,
        baseCommit: meta.baseCommit,
        repoRoot: meta.repoRoot,
        createdAt: meta.createdAt,
      });
    }
  }
  return found;
}

export interface MachineSessionWorktree extends ListedSessionWorktree {
  /** The newest of its creation, its last commit and its last index write, milliseconds. */
  lastActiveMs: number;
  /** Bytes of the files in the folder (links not followed); undefined when not measured. */
  sizeBytes?: number;
}

async function mtimeOf(file: string): Promise<number> {
  try {
    return (await nodeFs.stat(file)).mtimeMs;
  } catch {
    return 0;
  }
}

/** Sums file sizes under `dir` without following links or junctions, and skipping `.git`. */
async function folderSize(dir: string): Promise<number> {
  let total = 0;
  const stack = [dir];
  while (stack.length > 0) {
    const current = stack.pop()!;
    let entries: Dirent[];
    try {
      entries = await nodeFs.readdir(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (current === dir && entry.name === ".git") {
        continue;
      }
      const full = path.join(current, entry.name);
      if (entry.isSymbolicLink()) {
        continue;
      }
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        try {
          total += (await nodeFs.lstat(full)).size;
        } catch {
          // gone meanwhile
        }
      }
    }
  }
  return total;
}

/**
 * Every session worktree under the worktrees root, on this machine and for
 * every repository, found from the folders and their session metadata (Loop
 * worktrees have none and are not listed).
 */
export async function listMachineSessionWorktrees(
  options: { root?: string; measureSize?: boolean } = {},
): Promise<MachineSessionWorktree[]> {
  const root = options.root ?? defaultWorktreeRoot();
  const found: MachineSessionWorktree[] = [];
  let repos: Dirent[];
  try {
    repos = await nodeFs.readdir(root, { withFileTypes: true });
  } catch {
    return [];
  }
  for (const repo of repos.filter((d) => d.isDirectory())) {
    let dirs: Dirent[];
    try {
      dirs = await nodeFs.readdir(path.join(root, repo.name), {
        withFileTypes: true,
      });
    } catch {
      continue;
    }
    for (const d of dirs.filter((x) => x.isDirectory())) {
      const wtPath = path.join(root, repo.name, d.name);
      const meta = await readMetadata(wtPath);
      if (!meta || !isSessionBranch(meta.branch)) {
        continue;
      }
      const lastActiveMs = Math.max(
        meta.createdAt || 0,
        await mtimeOf(path.join(meta.admin, "logs", "HEAD")),
        await mtimeOf(path.join(meta.admin, "index")),
      );
      found.push({
        path: wtPath,
        branch: meta.branch,
        sessionId: meta.sessionId,
        baseCommit: meta.baseCommit,
        repoRoot: meta.repoRoot,
        createdAt: meta.createdAt,
        lastActiveMs,
        ...(options.measureSize === false
          ? {}
          : { sizeBytes: await folderSize(wtPath) }),
      });
    }
  }
  return found;
}

export interface CleanupOptions {
  /** At most this many session worktrees stay on the machine. */
  maxCount: number;
  /** Also remove those idle for longer than this. */
  olderThanMs?: number;
  /** A worktree whose session is open is never removed. */
  isSessionOpen: (sessionId: string) => boolean | Promise<boolean>;
  root?: string;
  /** For tests: the current time. */
  now?: number;
  measureSize?: boolean;
}

export interface CleanupResult {
  removed: MachineSessionWorktree[];
  kept: (MachineSessionWorktree & { reason: string })[];
}

/**
 * Removes the session worktrees beyond `maxCount` (oldest activity first)
 * and those idle longer than `olderThanMs`, except one whose session is
 * open, one with uncommitted changes and one whose branch has changes the
 * parent's HEAD lacks. Says what was removed, and what was kept and why.
 * Not wired to a timer here.
 */
export async function cleanupSessionWorktrees(
  options: CleanupOptions,
  deps: SessionWorktreeDeps,
): Promise<CleanupResult> {
  const now = options.now ?? Date.now();
  const all = (
    await listMachineSessionWorktrees({
      root: options.root,
      measureSize: options.measureSize,
    })
  ).sort((a, b) => b.lastActiveMs - a.lastActiveMs);
  const result: CleanupResult = { removed: [], kept: [] };
  const cap = Math.max(0, Math.floor(options.maxCount));
  for (let i = 0; i < all.length; i++) {
    const w = all[i];
    const beyondCap = i >= cap;
    const tooOld =
      options.olderThanMs !== undefined &&
      now - w.lastActiveMs > options.olderThanMs;
    if (!beyondCap && !tooOld) {
      result.kept.push({ ...w, reason: "within the count and age limits" });
      continue;
    }
    if (await options.isSessionOpen(w.sessionId)) {
      result.kept.push({ ...w, reason: "its session is open" });
      continue;
    }
    let outcome: DiscardResult;
    try {
      outcome = await discardSessionWorktree(
        { worktree: w, force: false, root: options.root },
        deps,
      );
    } catch (e) {
      result.kept.push({ ...w, reason: (e as Error).message });
      continue;
    }
    if (outcome.status === "discarded") {
      result.removed.push(w);
    } else {
      result.kept.push({ ...w, reason: outcome.message });
    }
  }
  return result;
}
