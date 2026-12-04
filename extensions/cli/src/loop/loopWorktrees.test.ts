import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createCoreLoopWorktrees, planSlug } from "./loopWorktrees.js";

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf-8" });

/** The CLI's wave worktrees, on a real repository and the real core service. */
describe("createCoreLoopWorktrees", () => {
  let base: string;
  let repo: string;
  let root: string;
  let notices: string[];

  const make = (cwd = repo) =>
    createCoreLoopWorktrees({
      cwd: () => cwd,
      slug: () => "plan",
      root,
      notify: (m) => notices.push(m),
    });

  beforeEach(() => {
    base = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), "loop-worktrees-")),
    );
    repo = path.join(base, "repo");
    root = path.join(base, "worktrees");
    notices = [];
    fs.mkdirSync(path.join(repo, "src"), { recursive: true });
    git(repo, "init", "-q");
    git(repo, "config", "user.email", "t@example.invalid");
    git(repo, "config", "user.name", "t");
    git(repo, "config", "commit.gpgsign", "false");
    git(repo, "config", "core.autocrlf", "false");
    fs.writeFileSync(path.join(repo, "src", "a.txt"), "a\n");
    fs.writeFileSync(path.join(repo, "src", "b.txt"), "b\n");
    git(repo, "add", "-A");
    git(repo, "commit", "-q", "-m", "init");
  });

  afterEach(() => {
    fs.rmSync(base, { recursive: true, force: true });
  });

  it("makes a continued/loop branch worktree from the repository's top level when started in a subdirectory", async () => {
    const ops = make(path.join(repo, "src"));
    const wt = await ops.create("1");
    expect(fs.existsSync(path.join(wt, "src", "a.txt"))).toBe(true);
    expect(git(repo, "branch", "--list", "continued/loop-plan-1")).toContain(
      "continued/loop-plan-1",
    );
    await ops.remove(wt);
    expect(fs.existsSync(wt)).toBe(false);
    expect(git(repo, "branch", "--list", "continued/loop-plan-1").trim()).toBe(
      "",
    );
  });

  it("carries the checkout's uncommitted state into the worktree", async () => {
    fs.writeFileSync(path.join(repo, "src", "a.txt"), "dirty\n");
    fs.writeFileSync(path.join(repo, "new.txt"), "new\n");
    const wt = await make().create("1");
    expect(fs.readFileSync(path.join(wt, "src", "a.txt"), "utf-8")).toBe(
      "dirty\n",
    );
    expect(fs.existsSync(path.join(wt, "new.txt"))).toBe(true);
  });

  it("applies a worker's patch from a subdirectory start", async () => {
    const ops = make(path.join(repo, "src"));
    const wt = await ops.create("1");
    fs.writeFileSync(path.join(wt, "src", "a.txt"), "changed\n");
    git(wt, "add", "-A");
    const patch = git(wt, "diff", "--cached");
    expect(await ops.apply(patch)).toEqual({ ok: true });
    expect(fs.readFileSync(path.join(repo, "src", "a.txt"), "utf-8")).toBe(
      "changed\n",
    );
  });

  it("refuses a patch for a file the person changed after the wave started", async () => {
    const ops = make();
    const wt = await ops.create("1");
    fs.writeFileSync(path.join(wt, "src", "a.txt"), "worker\n");
    git(wt, "add", "-A");
    const patch = git(wt, "diff", "--cached");
    fs.writeFileSync(path.join(repo, "src", "a.txt"), "person\n");
    const result = await ops.apply(patch);
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.reason).toContain("src/a.txt");
    expect(fs.readFileSync(path.join(repo, "src", "a.txt"), "utf-8")).toBe(
      "person\n",
    );
  });

  it("refuses a second worker's patch for a file an earlier worker of the wave merged", async () => {
    const ops = make();
    const one = await ops.create("1");
    const two = await ops.create("2");
    const patchOf = (wt: string, text: string) => {
      fs.writeFileSync(path.join(wt, "src", "a.txt"), text);
      git(wt, "add", "-A");
      return git(wt, "diff", "--cached");
    };
    expect(await ops.apply(patchOf(one, "one\n"))).toEqual({ ok: true });
    const second = await ops.apply(patchOf(two, "two\n"));
    expect(second.ok).toBe(false);
  });

  it("removes what an earlier wave left on the same item", async () => {
    const wt = await make().create("1");
    // A new service, as after a restart: the old worktree is still there
    const again = await make().create("1");
    expect(again).toBe(wt);
    expect(git(repo, "worktree", "list")).toContain("loop-plan-1");
  });

  it("treats an empty patch as applied and a failed apply as a refusal", async () => {
    const ops = make();
    await ops.create("1");
    expect(await ops.apply("  \n")).toEqual({ ok: true });
    const bad = await ops.apply(
      "diff --git a/nope.txt b/nope.txt\n--- a/nope.txt\n+++ b/nope.txt\n@@ -1 +1 @@\n-x\n+y\n",
    );
    expect(bad.ok).toBe(false);
  });
});

describe("planSlug", () => {
  it("is the plan file's name without its extension", () => {
    expect(planSlug(".continuous/plans/fix-bug.md")).toBe("fix-bug");
    expect(planSlug("C:\\p\\plans\\x.md")).toBe("x");
    expect(planSlug(undefined)).toBe("plan");
  });
});
