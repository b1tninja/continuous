import { execFile, execFileSync } from "child_process";
import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";

import { afterEach, beforeEach, describe, expect, test } from "vitest";

import {
  createItemWorktree,
  listLoopWorktrees,
  type GitRunner,
} from "./worktree.js";
import {
  pruneLoopWorktrees,
  saveWorktreeDiff,
  selectWorktreesToPrune,
  type AgedWorktree,
} from "./worktreeHygiene.js";
import { worktreeIncludeFiles } from "./worktreeInclude.js";

const hasGit = (() => {
  try {
    execFileSync("git", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

const git: GitRunner = (args, cwd) =>
  new Promise((resolve, reject) => {
    execFile(
      "git",
      args,
      { cwd, maxBuffer: 64 * 1024 * 1024 },
      (error, stdout, stderr) =>
        error
          ? reject(new Error(stderr.trim() || error.message))
          : resolve(stdout),
    );
  });

const plainFs = {
  exists: (p: string) =>
    fs.access(p).then(
      () => true,
      () => false,
    ),
  readFile: (p: string) => fs.readFile(p, "utf8"),
};

function aged(name: string, mtimeMs: number): AgedWorktree {
  return {
    path: `/wt/${name}`,
    branch: `continued/loop-${name}`,
    head: "",
    mtimeMs,
  };
}

describe("selectWorktreesToPrune", () => {
  const five = [
    aged("a", 5),
    aged("b", 1),
    aged("c", 3),
    aged("d", 2),
    aged("e", 4),
  ];

  test("removes the oldest beyond the cap", () => {
    expect(selectWorktreesToPrune(five, 3).map((w) => w.path)).toEqual([
      "/wt/b",
      "/wt/d",
    ]);
  });

  test("removes nothing at or under the cap", () => {
    expect(selectWorktreesToPrune(five, 5)).toEqual([]);
    expect(selectWorktreesToPrune(five, 9)).toEqual([]);
  });

  test("never chooses a protected worktree", () => {
    const chosen = selectWorktreesToPrune(five, 3, ["/wt/b"]).map(
      (w) => w.path,
    );
    expect(chosen).toEqual(["/wt/d", "/wt/c"]);
  });
});

describe.skipIf(!hasGit)("worktree hygiene against a real repository", () => {
  let base: string;
  let repo: string;
  let root: string;
  const deps = () => ({ git, globalDir: path.join(base, "global") });
  const make = (itemId: string) =>
    createItemWorktree({ repo, slug: "s", itemId, root }, deps());

  beforeEach(async () => {
    base = await fs.mkdtemp(path.join(os.tmpdir(), "continued-hygiene-"));
    repo = path.join(base, "project");
    root = path.join(base, "worktrees");
    await fs.mkdir(repo, { recursive: true });
    await git(["init", "-q", "-b", "main"], repo);
    await git(["config", "user.email", "t@example.com"], repo);
    await git(["config", "user.name", "T"], repo);
    await git(["config", "commit.gpgsign", "false"], repo);
    await fs.writeFile(path.join(repo, "a.txt"), "a\n");
    await fs.writeFile(
      path.join(repo, ".gitignore"),
      ".env\nsecret/\nnoise.log\n",
    );
    await git(["add", "-A"], repo);
    await git(["commit", "-q", "-m", "initial"], repo);
    await fs.writeFile(path.join(repo, ".env"), "TOKEN=1\n");
    await fs.mkdir(path.join(repo, "secret"));
    await fs.writeFile(path.join(repo, "secret", "k.txt"), "k\n");
    await fs.writeFile(path.join(repo, "noise.log"), "log\n");
  });

  afterEach(async () => {
    await fs.rm(base, { recursive: true, force: true });
  });

  test(".worktreeinclude copies only the ignored files it names", async () => {
    await fs.writeFile(path.join(repo, ".worktreeinclude"), ".env\nsecret/\n");
    const listed = await worktreeIncludeFiles(repo, git, plainFs);
    expect(listed.sort()).toEqual([".env", "secret/k.txt"]);

    const wt = await make("i1");
    expect(await fs.readFile(path.join(wt.path, ".env"), "utf8")).toBe(
      "TOKEN=1\n",
    );
    expect(
      await fs.readFile(path.join(wt.path, "secret", "k.txt"), "utf8"),
    ).toBe("k\n");
    await expect(fs.access(path.join(wt.path, "noise.log"))).rejects.toThrow();
  });

  test("without .worktreeinclude no ignored file is copied", async () => {
    const wt = await make("i2");
    await expect(fs.access(path.join(wt.path, ".env"))).rejects.toThrow();
  });

  test("a pattern that names a tracked file copies nothing extra", async () => {
    await fs.writeFile(path.join(repo, ".worktreeinclude"), "a.txt\n");
    expect(await worktreeIncludeFiles(repo, git, plainFs)).toEqual([]);
  });

  test("pruning keeps the newest and saves each removed diff first", async () => {
    const made = [await make("w1"), await make("w2"), await make("w3")];
    await fs.writeFile(path.join(made[0].path, "worker.txt"), "work\n");
    const mtimes = new Map(made.map((w, i) => [w.path, i + 1]));
    const diffDir = path.join(base, "saved");

    const result = await pruneLoopWorktrees(
      repo,
      { keep: 2, diffDir, mtimeOf: async (d) => mtimes.get(d) ?? 0 },
      deps(),
    );

    expect(result.removed.map((r) => r.branch)).toEqual([
      "continued/loop-s-w1",
    ]);
    const patch = await fs.readFile(result.removed[0].patch as string, "utf8");
    expect(patch).toContain("worker.txt");
    const left = (await listLoopWorktrees(repo, deps()))
      .map((w) => w.branch)
      .sort();
    expect(left).toEqual(["continued/loop-s-w2", "continued/loop-s-w3"]);
    await expect(fs.access(made[0].path)).rejects.toThrow();
  });

  test("a worktree with no change saves no patch", async () => {
    const wt = await make("w9");
    expect(
      await saveWorktreeDiff(repo, wt, path.join(base, "saved"), deps()),
    ).toBeUndefined();
  });
});
