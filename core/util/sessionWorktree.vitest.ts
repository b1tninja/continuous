import { execFile, execFileSync, spawn } from "child_process";
import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";

import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { acquireWriter } from "./checkoutWriterLock.js";
import {
  cleanupSessionWorktrees,
  commitTurn,
  createSessionWorktree,
  discardSessionWorktree,
  FALLBACK_IDENTITY,
  gitRunnerOf,
  isSessionBranch,
  listMachineSessionWorktrees,
  mergePreview,
  mergeSessionBranch,
  removeTreeNoFollow,
  sessionBranchName,
  SessionWorktreeError,
  summarizeSessionWorktree,
  type GitExec,
  type SessionWorktree,
  type SessionWorktreeDeps,
} from "./sessionWorktree.js";
import { gitArgsFor } from "./worktree.js";

const hasGit = (() => {
  try {
    execFileSync("git", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();
if (!hasGit) {
  console.warn(
    "sessionWorktree.vitest.ts: git is not on the PATH, so the session worktree tests are skipped.",
  );
}

// Real git runs here; on a busy machine a test takes many seconds.
const SLOW = 600_000;

/**
 * Git isolated from the machine: no global or system config (so no hooks
 * path, identity or autocrlf of the developer's), no discovery above the
 * temp folder, and no GIT_DIR / GIT_INDEX_FILE inherited from a hook that
 * runs the tests, which would point git at the real repository.
 */
function isolatedGit(base: string): GitExec {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^GIT_/i.test(key)) {
      delete env[key];
    }
  }
  env.GIT_CONFIG_GLOBAL = path.join(base, "empty-global.gitconfig");
  env.GIT_CONFIG_NOSYSTEM = "1";
  env.GIT_CEILING_DIRECTORIES = path.dirname(base);
  env.GIT_TERMINAL_PROMPT = "0";
  return (args, cwd) =>
    new Promise((resolve, reject) => {
      execFile(
        "git",
        gitArgsFor(args),
        { cwd, env, maxBuffer: 64 * 1024 * 1024, windowsHide: true },
        (error, stdout, stderr) => {
          const code = (error as { code?: unknown } | null)?.code;
          if (error && typeof code !== "number") {
            reject(error);
          } else {
            resolve({ code: error ? (code as number) : 0, stdout, stderr });
          }
        },
      );
    });
}

describe.skipIf(!hasGit)("session worktrees against real repositories", () => {
  let base: string;
  let repo: string;
  let root: string;
  let deps: SessionWorktreeDeps;
  let git: (args: string[], cwd?: string) => Promise<string>;

  beforeEach(async () => {
    // Spaces in every folder on the way, as in "C:\Users\First Last".
    base = await fs.mkdtemp(path.join(os.tmpdir(), "continued session wt-"));
    await fs.writeFile(path.join(base, "empty-global.gitconfig"), "");
    repo = path.join(base, "my project");
    root = path.join(base, "work trees");
    const exec = isolatedGit(base);
    const runner = gitRunnerOf(exec);
    git = (args, cwd = repo) => runner(args, cwd);
    deps = { git: exec, globalDir: path.join(base, "global dir") };
    await fs.mkdir(repo, { recursive: true });
    await git(["init", "-q", "-b", "main"]);
    await git(["config", "user.email", "person@example.com"]);
    await git(["config", "user.name", "Person"]);
    await git(["config", "core.autocrlf", "false"]);
    await fs.writeFile(path.join(repo, "a.txt"), "a1\na2\na3\n");
    await fs.writeFile(
      path.join(repo, "b.txt"),
      "b1\nb2\nb3\nb4\nb5\nb6\nb7\nb8\n",
    );
    await fs.writeFile(path.join(repo, ".gitignore"), "ignored.txt\n");
    await git(["add", "-A"]);
    await git(["commit", "-q", "-m", "initial"]);
  });

  afterEach(async () => {
    // A worktree's files can stay locked a moment on Windows; retry the delete.
    await fs.rm(base, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 200,
    });
  });

  async function create(
    sessionId = "1a2b3c4d-0000-4000-8000-000000000001",
    slug = "fix tests",
  ): Promise<SessionWorktree> {
    return createSessionWorktree(
      { repoRoot: repo, sessionId, slug, root },
      deps,
    );
  }

  /** Everything `git status` and the refs say about the parent, for before/after comparisons. */
  async function snapshot(): Promise<string> {
    const status = await git([
      "status",
      "--porcelain=v1",
      "-z",
      "--untracked-files=all",
    ]);
    const refs = await git([
      "for-each-ref",
      "--format=%(refname) %(objectname)",
    ]);
    const staged = await git(["diff", "--cached", "--binary"]);
    const unstaged = await git(["diff", "--binary"]);
    const stash = await git(["stash", "list"]);
    const merging = await git(["rev-parse", "--git-path", "MERGE_HEAD"]);
    const mergeHead = await fs.access(path.resolve(repo, merging.trim())).then(
      () => "MERGE_HEAD present",
      () => "",
    );
    return [status, refs, staged, unstaged, stash, mergeHead].join("\n---\n");
  }

  test(
    "create carries uncommitted and untracked changes, and leaves the parent as it was",
    async () => {
      await fs.writeFile(path.join(repo, "a.txt"), "a1\na2 edited\na3\n");
      await fs.mkdir(path.join(repo, "new dir"), { recursive: true });
      await fs.writeFile(
        path.join(repo, "new dir", "untracked.txt"),
        "fresh\n",
      );
      await fs.writeFile(path.join(repo, "ignored.txt"), "noise\n");
      const before = await snapshot();

      const wt = await create();

      expect(wt.kind).toBe("worktree");
      expect(wt.branch).toBe("continued/fix-tests-1a2b3c4d");
      expect(wt.path).toBe(path.join(root, "my project", "fix-tests-1a2b3c4d"));
      expect(await fs.realpath(wt.repoRoot)).toBe(await fs.realpath(repo));
      expect(wt.baseCommit).toMatch(/^[0-9a-f]{40}$/);
      expect(await fs.readFile(path.join(wt.path, "a.txt"), "utf8")).toBe(
        "a1\na2 edited\na3\n",
      );
      expect(
        await fs.readFile(
          path.join(wt.path, "new dir", "untracked.txt"),
          "utf8",
        ),
      ).toBe("fresh\n");
      await expect(
        fs.access(path.join(wt.path, "ignored.txt")),
      ).rejects.toThrow();
      // The baseline sits on the parent's HEAD and the worktree is clean after it.
      expect((await git(["rev-parse", "HEAD^"], wt.path)).trim()).toBe(
        (await git(["rev-parse", "HEAD"])).trim(),
      );
      expect(await git(["status", "--porcelain"], wt.path)).toBe("");
      // The only change to the parent's repository is the new branch.
      expect(
        (await snapshot()).replace(
          new RegExp(`refs/heads/${wt.branch} [0-9a-f]+\\n`),
          "",
        ),
      ).toBe(before);

      const listed = await listMachineSessionWorktrees({ root });
      expect(listed.map((w) => [w.branch, w.sessionId])).toEqual([
        [wt.branch, "1a2b3c4d-0000-4000-8000-000000000001"],
      ]);
      expect(listed[0].sizeBytes).toBeGreaterThan(0);

      // The same session cannot get a second one; the error says where the first is.
      const again = await create().catch((e) => e);
      expect(again).toBeInstanceOf(SessionWorktreeError);
      expect(again.code).toBe("branch-exists");
      expect(again.message).toContain(wt.branch);
    },
    SLOW,
  );

  test(
    "commitTurn makes no commit when nothing changed, and commits new, edited and deleted files",
    async () => {
      const wt = await create();
      const none = await commitTurn({ worktree: wt, message: "turn 1" }, deps);
      expect(none).toMatchObject({
        committed: false,
        reason: "nothing-changed",
      });
      expect(none.committed === false && none.message).toContain(wt.path);

      await fs.writeFile(
        path.join(wt.path, "b.txt"),
        "b1\nb2\nb3\nb4\nb5\nb6\nb7\nb8 child\n",
      );
      await fs.writeFile(path.join(wt.path, "c.txt"), "new\n");
      await fs.rm(path.join(wt.path, "a.txt"));
      const done = await commitTurn({ worktree: wt, message: "turn 2" }, deps);
      expect(done).toMatchObject({ committed: true });
      expect(done.committed && done.files.sort()).toEqual([
        "a.txt",
        "b.txt",
        "c.txt",
      ]);
      expect(await git(["status", "--porcelain"], wt.path)).toBe("");
      // The repository's own identity, not an invented one.
      expect(
        (
          await git(["log", "-1", "--format=%an <%ae>|%cn <%ce>|%s"], wt.path)
        ).trim(),
      ).toBe("Person <person@example.com>|Person <person@example.com>|turn 2");

      const summary = await summarizeSessionWorktree({ worktree: wt }, deps);
      expect(summary).toMatchObject({
        filesChanged: 3,
        insertions: 2,
        deletions: 4,
        commitsAhead: 1,
        uncommittedFiles: [],
        unmerged: true,
      });
    },
    SLOW,
  );

  test(
    "without a configured identity the internal commits use the documented local one",
    async () => {
      await git(["config", "--unset", "user.name"]);
      await git(["config", "--unset", "user.email"]);
      const wt = await create();
      await fs.writeFile(path.join(wt.path, "c.txt"), "x\n");
      await commitTurn({ worktree: wt, message: "turn" }, deps);
      expect(
        (await git(["log", "-2", "--format=%an <%ae>"], wt.path))
          .trim()
          .split("\n"),
      ).toEqual([
        `${FALLBACK_IDENTITY.name} <${FALLBACK_IDENTITY.email}>`,
        `${FALLBACK_IDENTITY.name} <${FALLBACK_IDENTITY.email}>`,
      ]);
      // Nothing was written to the repository's configuration.
      expect(
        (await isolatedGit(base)(["config", "--get", "user.email"], repo)).code,
      ).toBe(1);
    },
    SLOW,
  );

  test(
    "internal commits do not run the repository's pre-commit hook",
    async () => {
      const hooks = path.join(base, "hooks");
      await fs.mkdir(hooks, { recursive: true });
      await fs.writeFile(
        path.join(hooks, "pre-commit"),
        "#!/bin/sh\nexit 1\n",
        { mode: 0o755 },
      );
      await git(["config", "core.hooksPath", hooks.replace(/\\/g, "/")]);
      const wt = await create();
      await fs.writeFile(path.join(wt.path, "c.txt"), "x\n");
      expect(
        await commitTurn({ worktree: wt, message: "turn" }, deps),
      ).toMatchObject({ committed: true });
    },
    SLOW,
  );

  test(
    "a clean merge stages the change in the parent, commits nothing, and keeps the person's own edits",
    async () => {
      await fs.writeFile(path.join(repo, "a.txt"), "a1\na2 person\na3\n");
      const wt = await create();
      await fs.writeFile(
        path.join(wt.path, "b.txt"),
        "b1\nb2\nb3\nb4\nb5\nb6\nb7\nb8 child\n",
      );
      await fs.writeFile(path.join(wt.path, "c.txt"), "made by the child\n");
      await commitTurn({ worktree: wt, message: "turn" }, deps);
      const head = (await git(["rev-parse", "HEAD"])).trim();

      const preview = await mergePreview(
        { repoRoot: repo, branch: wt.branch },
        deps,
      );
      expect(preview).toEqual({
        status: "clean",
        files: ["b.txt", "c.txt"],
        dirtyFiles: [],
      });

      const result = await mergeSessionBranch(
        { repoRoot: repo, branch: wt.branch },
        deps,
      );
      expect(result).toMatchObject({
        status: "merged",
        committed: false,
        files: ["b.txt", "c.txt"],
      });
      expect((await git(["rev-parse", "HEAD"])).trim()).toBe(head);
      expect(await fs.readFile(path.join(repo, "b.txt"), "utf8")).toBe(
        "b1\nb2\nb3\nb4\nb5\nb6\nb7\nb8 child\n",
      );
      expect(await fs.readFile(path.join(repo, "c.txt"), "utf8")).toBe(
        "made by the child\n",
      );
      // Staged for review; the person's own edit is still theirs and unstaged.
      expect(
        (await git(["diff", "--cached", "--name-only"])).trim().split("\n"),
      ).toEqual(["b.txt", "c.txt"]);
      expect((await git(["diff", "--name-only"])).trim()).toBe("a.txt");
      expect(await fs.readFile(path.join(repo, "a.txt"), "utf8")).toBe(
        "a1\na2 person\na3\n",
      );

      // Merging again finds nothing new.
      expect(
        await mergeSessionBranch({ repoRoot: repo, branch: wt.branch }, deps),
      ).toMatchObject({
        status: "nothing-to-merge",
      });
    },
    SLOW,
  );

  test(
    "a merge that would change a file with uncommitted changes refuses, names it, and changes nothing",
    async () => {
      const wt = await create();
      await fs.writeFile(
        path.join(wt.path, "b.txt"),
        "b1\nb2\nb3\nb4\nb5\nb6\nb7\nb8 child\n",
      );
      await commitTurn({ worktree: wt, message: "turn" }, deps);
      // The person edits the other end of the same file: no conflict, but theirs.
      await fs.writeFile(
        path.join(repo, "b.txt"),
        "b1 person\nb2\nb3\nb4\nb5\nb6\nb7\nb8\n",
      );
      const before = await snapshot();

      expect(
        await mergePreview({ repoRoot: repo, branch: wt.branch }, deps),
      ).toEqual({
        status: "clean",
        files: ["b.txt"],
        dirtyFiles: ["b.txt"],
      });
      const result = await mergeSessionBranch(
        { repoRoot: repo, branch: wt.branch },
        deps,
      );
      expect(result).toMatchObject({ status: "dirty", files: ["b.txt"] });
      expect(result.status === "dirty" && result.message).toContain("b.txt");
      expect(await snapshot()).toBe(before);
      expect(await fs.readFile(path.join(repo, "b.txt"), "utf8")).toBe(
        "b1 person\nb2\nb3\nb4\nb5\nb6\nb7\nb8\n",
      );
    },
    SLOW,
  );

  test(
    "an untracked or ignored file where the branch adds one counts as uncommitted",
    async () => {
      const wt = await create();
      await fs.writeFile(path.join(wt.path, "ignored.txt"), "from the child\n");
      await git(["add", "-f", "ignored.txt"], wt.path);
      await commitTurn({ worktree: wt, message: "turn" }, deps);
      await fs.writeFile(
        path.join(repo, "ignored.txt"),
        "the person's secret\n",
      );
      const result = await mergeSessionBranch(
        { repoRoot: repo, branch: wt.branch },
        deps,
      );
      expect(result).toMatchObject({ status: "dirty", files: ["ignored.txt"] });
      expect(await fs.readFile(path.join(repo, "ignored.txt"), "utf8")).toBe(
        "the person's secret\n",
      );
    },
    SLOW,
  );

  test(
    "a conflicting merge lists the files and leaves status, refs and files exactly as before",
    async () => {
      const wt = await create();
      await fs.writeFile(
        path.join(wt.path, "b.txt"),
        "b1 child\nb2\nb3\nb4\nb5\nb6\nb7\nb8\n",
      );
      await commitTurn({ worktree: wt, message: "turn" }, deps);
      await fs.writeFile(
        path.join(repo, "b.txt"),
        "b1 parent\nb2\nb3\nb4\nb5\nb6\nb7\nb8\n",
      );
      await git(["commit", "-q", "-am", "parent moves on"]);
      await fs.writeFile(path.join(repo, "a.txt"), "a1\nunrelated dirty\na3\n");
      const before = await snapshot();
      const bBefore = await fs.readFile(path.join(repo, "b.txt"), "utf8");

      const preview = await mergePreview(
        { repoRoot: repo, branch: wt.branch },
        deps,
      );
      expect(preview).toMatchObject({
        status: "conflict",
        conflicts: ["b.txt"],
      });
      const result = await mergeSessionBranch(
        { repoRoot: repo, branch: wt.branch },
        deps,
      );
      expect(result).toMatchObject({ status: "conflict", files: ["b.txt"] });
      expect(await snapshot()).toBe(before);
      expect(await fs.readFile(path.join(repo, "b.txt"), "utf8")).toBe(bBefore);
    },
    SLOW,
  );

  test(
    "two sessions editing different files both merge; two editing the same lines, the second conflicts",
    async () => {
      const one = await create("aaaaaaaa-1", "one");
      const two = await create("bbbbbbbb-2", "two");
      const three = await create("cccccccc-3", "three");
      await fs.writeFile(path.join(one.path, "a.txt"), "a1 one\na2\na3\n");
      await fs.writeFile(
        path.join(two.path, "b.txt"),
        "b1 two\nb2\nb3\nb4\nb5\nb6\nb7\nb8\n",
      );
      await fs.writeFile(path.join(three.path, "a.txt"), "a1 three\na2\na3\n");
      for (const wt of [one, two, three]) {
        await commitTurn({ worktree: wt, message: "turn" }, deps);
      }

      expect(
        await mergeSessionBranch({ repoRoot: repo, branch: one.branch }, deps),
      ).toMatchObject({
        status: "merged",
        files: ["a.txt"],
      });
      expect(
        await mergeSessionBranch({ repoRoot: repo, branch: two.branch }, deps),
      ).toMatchObject({
        status: "merged",
        files: ["b.txt"],
      });
      expect(await fs.readFile(path.join(repo, "a.txt"), "utf8")).toBe(
        "a1 one\na2\na3\n",
      );
      expect(await fs.readFile(path.join(repo, "b.txt"), "utf8")).toBe(
        "b1 two\nb2\nb3\nb4\nb5\nb6\nb7\nb8\n",
      );

      const before = await snapshot();
      expect(
        await mergeSessionBranch(
          { repoRoot: repo, branch: three.branch },
          deps,
        ),
      ).toMatchObject({
        status: "conflict",
        files: ["a.txt"],
      });
      expect(await snapshot()).toBe(before);
    },
    SLOW,
  );

  test(
    "mode commit commits on the person's branch, and refuses when something else is staged",
    async () => {
      const wt = await create();
      await fs.writeFile(path.join(wt.path, "c.txt"), "child\n");
      await commitTurn({ worktree: wt, message: "turn" }, deps);

      await fs.writeFile(
        path.join(repo, "a.txt"),
        "a1 staged by the person\na2\na3\n",
      );
      await git(["add", "a.txt"]);
      expect(
        await mergeSessionBranch(
          { repoRoot: repo, branch: wt.branch, mode: "commit" },
          deps,
        ),
      ).toMatchObject({ status: "refused", reason: "staged-changes" });
      await git(["reset", "-q", "--hard"]);

      const result = await mergeSessionBranch(
        {
          repoRoot: repo,
          branch: wt.branch,
          mode: "commit",
          message: "Take the child's c.txt",
        },
        deps,
      );
      expect(result).toMatchObject({ status: "merged", committed: true });
      expect((await git(["log", "-1", "--format=%s|%ae"])).trim()).toBe(
        "Take the child's c.txt|person@example.com",
      );
      expect(await git(["status", "--porcelain"])).toBe("");

      // Its changes are in HEAD now: not unmerged, and discard needs no force.
      expect(
        (await summarizeSessionWorktree({ worktree: wt }, deps)).unmerged,
      ).toBe(false);
      expect(
        await discardSessionWorktree({ worktree: wt }, deps),
      ).toMatchObject({
        status: "discarded",
        branchDeleted: true,
      });
    },
    SLOW,
  );

  test(
    "discard refuses unmerged commits and uncommitted changes, naming them, then removes with force",
    async () => {
      const wt = await create();
      await fs.writeFile(path.join(wt.path, "c.txt"), "1\n");
      await commitTurn({ worktree: wt, message: "turn 1" }, deps);
      await fs.writeFile(path.join(wt.path, "c.txt"), "2\n");
      await commitTurn({ worktree: wt, message: "turn 2" }, deps);

      const unmerged = await discardSessionWorktree({ worktree: wt }, deps);
      expect(unmerged).toMatchObject({
        status: "refused",
        reason: "unmerged",
        commits: 2,
      });
      expect(unmerged.status === "refused" && unmerged.message).toMatch(
        /2 commits.*Merge the branch first.*force/,
      );

      await fs.writeFile(path.join(wt.path, "d.txt"), "pending\n");
      expect(
        await discardSessionWorktree({ worktree: wt }, deps),
      ).toMatchObject({
        status: "refused",
        reason: "uncommitted",
        files: ["d.txt"],
      });
      await fs.access(wt.path);

      expect(
        await discardSessionWorktree({ worktree: wt, force: true }, deps),
      ).toMatchObject({
        status: "discarded",
        branchDeleted: true,
      });
      await expect(fs.access(wt.path)).rejects.toThrow();
      expect((await git(["branch", "--list", "continued/*"])).trim()).toBe("");
    },
    SLOW,
  );

  test(
    "discard never deletes a folder that is not a registered worktree",
    async () => {
      const wt = await create();
      const stranger = path.join(base, "someone's folder");
      await fs.mkdir(stranger);
      await fs.writeFile(path.join(stranger, "precious.txt"), "keep\n");
      const result = await discardSessionWorktree(
        {
          worktree: { path: stranger, branch: wt.branch, repoRoot: repo },
          force: true,
          root,
        },
        deps,
      );
      expect(result.status).toBe("discarded");
      expect(result.status === "discarded" && result.message).toBeTruthy();
      expect(
        await fs.readFile(path.join(stranger, "precious.txt"), "utf8"),
      ).toBe("keep\n");
      // The real worktree still has its branch checked out, so git kept both.
      await fs.access(path.join(wt.path, ".git"));
    },
    SLOW,
  );

  test(
    "the writer lock keeps a second session out of the parent's merge",
    async () => {
      const wt = await create();
      await fs.writeFile(path.join(wt.path, "c.txt"), "child\n");
      await commitTurn({ worktree: wt, message: "turn" }, deps);
      expect(
        acquireWriter(
          { checkout: repo, sessionId: "person-session" },
          { globalDir: deps.globalDir },
        ).acquired,
      ).toBe(true);
      expect(
        await mergeSessionBranch(
          { repoRoot: repo, branch: wt.branch, asSession: "someone-else" },
          deps,
        ),
      ).toMatchObject({ status: "refused", reason: "writer-busy" });
      expect(
        await mergeSessionBranch(
          { repoRoot: repo, branch: wt.branch, asSession: "person-session" },
          deps,
        ),
      ).toMatchObject({ status: "merged" });
    },
    SLOW,
  );

  test(
    "cleanup removes the oldest beyond the cap but keeps dirty, unmerged and open ones",
    async () => {
      const clean = await create("11111111", "clean");
      const dirty = await create("22222222", "dirty");
      const unmerged = await create("33333333", "unmerged");
      const open = await create("44444444", "open");
      await fs.writeFile(path.join(dirty.path, "x.txt"), "not committed\n");
      await fs.writeFile(path.join(unmerged.path, "y.txt"), "committed\n");
      await commitTurn({ worktree: unmerged, message: "turn" }, deps);

      const result = await cleanupSessionWorktrees(
        {
          root,
          maxCount: 0,
          isSessionOpen: (id) => id === "44444444",
          measureSize: false,
        },
        deps,
      );
      expect(result.removed.map((w) => w.branch)).toEqual([clean.branch]);
      const kept = Object.fromEntries(
        result.kept.map((k) => [k.branch, k.reason]),
      );
      expect(kept[dirty.branch]).toContain("not committed");
      expect(kept[unmerged.branch]).toContain("1 commit");
      expect(kept[open.branch]).toBe("its session is open");
      await expect(fs.access(clean.path)).rejects.toThrow();

      // Within the cap and young enough: nothing is a candidate.
      const calm = await cleanupSessionWorktrees(
        {
          root,
          maxCount: 10,
          olderThanMs: 60_000,
          isSessionOpen: () => false,
          measureSize: false,
        },
        deps,
      );
      expect(calm.removed).toEqual([]);
      expect(
        calm.kept.every((k) => k.reason === "within the count and age limits"),
      ).toBe(true);
    },
    SLOW,
  );

  test(
    "a folder that is not a repository, an unborn HEAD and a rebase in progress are refused",
    async () => {
      const plain = path.join(base, "plain folder");
      await fs.mkdir(plain);
      const notRepo = await createSessionWorktree(
        { repoRoot: plain, sessionId: "s1", slug: "x", root },
        deps,
      ).catch((e) => e);
      expect(notRepo).toMatchObject({ code: "not-a-repository" });
      expect(notRepo.message).toContain("git init");

      const empty = path.join(base, "empty repo");
      await fs.mkdir(empty);
      await git(["init", "-q", "-b", "main"], empty);
      const unborn = await createSessionWorktree(
        { repoRoot: empty, sessionId: "s1", slug: "x", root },
        deps,
      ).catch((e) => e);
      expect(unborn).toMatchObject({ code: "unborn-head" });

      // A rebase that stops on a conflict.
      await git(["checkout", "-q", "-b", "side"]);
      await fs.writeFile(path.join(repo, "a.txt"), "side\n");
      await git(["commit", "-q", "-am", "side"]);
      await git(["checkout", "-q", "main"]);
      await fs.writeFile(path.join(repo, "a.txt"), "main\n");
      await git(["commit", "-q", "-am", "main"]);
      await git(["checkout", "-q", "side"]);
      expect((await isolatedGit(base)(["rebase", "main"], repo)).code).not.toBe(
        0,
      );
      const rebasing = await create().catch((e) => e);
      expect(rebasing).toMatchObject({ code: "operation-in-progress" });
      expect(rebasing.message).toContain("git rebase --abort");
      expect((await git(["branch", "--list", "continued/*"])).trim()).toBe("");
    },
    SLOW,
  );

  test(
    "CRLF: core.autocrlf in the repository does not show every file as changed",
    async () => {
      // Blobs committed with CRLF before autocrlf was turned on, plus LF ones after.
      await fs.writeFile(path.join(repo, "crlf.txt"), "c1\r\nc2\r\nc3\r\n");
      await git(["add", "crlf.txt"]);
      await git(["commit", "-q", "-m", "crlf blob"]);
      await git(["config", "core.autocrlf", "true"]);
      await fs.writeFile(path.join(repo, "lf.txt"), "l1\nl2\nl3\n");
      await git(["add", "lf.txt"]);
      await git(["commit", "-q", "-m", "lf blob"]);
      // The parent's own checkout is rewritten as autocrlf would have it.
      await git(["rm", "-q", "--cached", "-r", "."]);
      await git(["reset", "-q", "--hard"]);
      expect(await git(["status", "--porcelain"])).toBe("");

      const wt = await create();
      expect(await git(["status", "--porcelain"], wt.path)).toBe("");
      expect(
        await commitTurn({ worktree: wt, message: "turn" }, deps),
      ).toMatchObject({ committed: false });

      // The child edits one line of the LF file in the worktree's CRLF form.
      const lf = await fs.readFile(path.join(wt.path, "lf.txt"), "utf8");
      await fs.writeFile(
        path.join(wt.path, "lf.txt"),
        lf.replace("l2", "l2 child"),
      );
      const turn = await commitTurn({ worktree: wt, message: "turn" }, deps);
      expect(turn.committed && turn.files).toEqual(["lf.txt"]);
      const summary = await summarizeSessionWorktree({ worktree: wt }, deps);
      expect(summary.files).toEqual([
        { path: "lf.txt", insertions: 1, deletions: 1 },
      ]);

      expect(
        await mergeSessionBranch({ repoRoot: repo, branch: wt.branch }, deps),
      ).toMatchObject({
        status: "merged",
        files: ["lf.txt"],
      });
      expect((await git(["status", "--porcelain"])).trim()).toBe("M  lf.txt");
      const merged = await fs.readFile(path.join(repo, "lf.txt"), "utf8");
      expect(merged.replace(/\r\n/g, "\n")).toBe("l1\nl2 child\nl3\n");
      expect(merged.includes("\r\n")).toBe(lf.includes("\r\n"));
    },
    SLOW,
  );

  test.skipIf(process.platform !== "win32")(
    "Windows: a folder held open keeps the worktree and its branch, and says what to do",
    async () => {
      const wt = await create();
      const held = path.join(wt.path, "held dir");
      await fs.mkdir(held);
      // A process whose current directory is inside the worktree holds the folder on Windows.
      const child = spawn(
        process.execPath,
        ["-e", "setTimeout(() => {}, 120000)"],
        { cwd: held, stdio: "ignore" },
      );
      try {
        await new Promise((r) => setTimeout(r, 500));
        const result = await discardSessionWorktree(
          { worktree: wt, force: true, root },
          deps,
        );
        expect(result).toMatchObject({ status: "locked", branch: wt.branch });
        expect(result.status === "locked" && result.message).toContain(
          "Close it",
        );
        expect((await git(["branch", "--list", wt.branch])).trim()).toBe(
          wt.branch,
        );
      } finally {
        const exited = new Promise((r) => child.once("exit", r));
        child.kill();
        await exited;
      }
      // Git unregistered the half-removed worktree; the second discard
      // removes what is left and the branch.
      const second = await discardSessionWorktree(
        { worktree: wt, force: true, root },
        deps,
      );
      expect(second).toEqual({
        status: "discarded",
        path: wt.path,
        branch: wt.branch,
        branchDeleted: true,
      });
      await expect(fs.access(wt.path)).rejects.toThrow();
    },
    SLOW,
  );

  test.skipIf(process.platform !== "win32")(
    "Windows: discarding a worktree does not delete through a junction inside it",
    async () => {
      const wt = await create();
      const outside = path.join(base, "outside");
      await fs.mkdir(outside);
      await fs.writeFile(path.join(outside, "canary.txt"), "keep me\n");
      execFileSync(
        "cmd",
        ["/c", "mklink", "/J", path.join(wt.path, "linked"), outside],
        { stdio: "ignore" },
      );
      expect(
        await discardSessionWorktree({ worktree: wt, force: true }, deps),
      ).toMatchObject({ status: "discarded" });
      expect(await fs.readFile(path.join(outside, "canary.txt"), "utf8")).toBe(
        "keep me\n",
      );

      // The fallback remover used after a half-finished removal does the same.
      const leftover = path.join(base, "leftover");
      await fs.mkdir(path.join(leftover, "sub"), { recursive: true });
      await fs.writeFile(path.join(leftover, "sub", "f.txt"), "x");
      execFileSync(
        "cmd",
        ["/c", "mklink", "/J", path.join(leftover, "sub", "linked"), outside],
        { stdio: "ignore" },
      );
      await removeTreeNoFollow(leftover);
      await expect(fs.access(leftover)).rejects.toThrow();
      expect(await fs.readFile(path.join(outside, "canary.txt"), "utf8")).toBe(
        "keep me\n",
      );
    },
    SLOW,
  );
});

describe("session worktree names", () => {
  test("branch names are continued/<slug>-<short id> and never fall in Loop's namespace", () => {
    expect(
      sessionBranchName(
        "Fix the tests",
        "3F2A9C1E-7b6d-4f00-9a1e-000000000000",
      ),
    ).toBe("continued/Fix-the-tests-3f2a9c1e");
    expect(sessionBranchName("loop-thing", "abc")).toBe(
      "continued/session-loop-thing-abc",
    );
    expect(sessionBranchName("Loop", "abc")).toBe("continued/session-Loop-abc");
    expect(sessionBranchName("", "")).toBe("continued/session-session");
    expect(sessionBranchName("x.lock", "abc")).toBe("continued/x-abc");
    expect(isSessionBranch("continued/fix-abc")).toBe(true);
    expect(isSessionBranch("continued/loop-plan-1")).toBe(false);
    expect(isSessionBranch("feature/x")).toBe(false);
  });
});
