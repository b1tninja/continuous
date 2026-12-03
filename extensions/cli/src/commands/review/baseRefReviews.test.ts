import { execFileSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { resolveReviewsFromRef, type RefGitRunner } from "./baseRefReviews.js";

describe("resolveReviewsFromRef with a scripted git", () => {
  let out: string;

  beforeEach(() => {
    out = fs.mkdtempSync(path.join(os.tmpdir(), "cn-base-ref-test-"));
  });
  afterEach(() => {
    fs.rmSync(out, { recursive: true, force: true });
  });

  const files: Record<string, string> = {
    ".continue/agents/security.md": "base security policy",
    ".continue/agents/style.md": "base style",
    ".continuous/agents/security.md": "continuous security",
    ".continue/checks/style.md": "a check with a shadowed name",
    ".continue/checks/notes.txt": "not markdown",
  };
  const git: RefGitRunner = (args) => {
    if (args[0] === "ls-tree") {
      return Object.keys(files).join("\0") + "\0";
    }
    if (args[0] === "show") {
      const file = args[1].replace(/^main:/, "");
      if (!(file in files)) throw new Error("missing");
      return files[file];
    }
    throw new Error(`unexpected ${args.join(" ")}`);
  };

  it("returns the markdown files of the ref, first folder wins on a name clash", () => {
    const found = resolveReviewsFromRef("main", out, git);
    const byName = Object.fromEntries(
      found.map((r) => [r.name, fs.readFileSync(r.source, "utf-8")]),
    );
    // `.continuous/agents` comes first, so its security.md shadows the other.
    expect(byName.security).toBe("continuous security");
    expect(byName.style).toBe("base style");
    expect(found).toHaveLength(2);
    expect(found.every((r) => r.sourceType === "local")).toBe(true);
  });

  it("gives an empty list when git cannot read the ref", () => {
    const failing: RefGitRunner = () => {
      throw new Error("bad revision");
    };
    expect(resolveReviewsFromRef("nope", out, failing)).toEqual([]);
  });
});

const hasGit = (() => {
  try {
    execFileSync("git", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

describe.skipIf(!hasGit)("resolveReviewsFromRef in a real repository", () => {
  let repo: string;
  let out: string;
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: repo, encoding: "utf-8" });
  const runner: RefGitRunner = (args) => git(...args);

  beforeEach(() => {
    repo = fs.mkdtempSync(path.join(os.tmpdir(), "cn-base-ref-repo-"));
    out = fs.mkdtempSync(path.join(os.tmpdir(), "cn-base-ref-out-"));
    git("init", "-q", "-b", "main");
    git("config", "user.email", "t@example.com");
    git("config", "user.name", "T");
    git("config", "commit.gpgsign", "false");
    fs.mkdirSync(path.join(repo, ".continue", "agents"), { recursive: true });
    fs.writeFileSync(
      path.join(repo, ".continue", "agents", "policy.md"),
      "BASE POLICY",
    );
    git("add", "-A");
    git("commit", "-q", "-m", "base");
    git("switch", "-q", "-c", "feature");
  });
  afterEach(() => {
    fs.rmSync(repo, { recursive: true, force: true });
    fs.rmSync(out, { recursive: true, force: true });
  });

  it("a branch that rewrites the policy file is still reviewed by the base's", () => {
    fs.writeFileSync(
      path.join(repo, ".continue", "agents", "policy.md"),
      "weakened by the pull request",
    );
    fs.writeFileSync(
      path.join(repo, ".continue", "agents", "added.md"),
      "added by the pull request",
    );
    git("add", "-A");
    git("commit", "-q", "-m", "change policy");

    const found = resolveReviewsFromRef("main", out, runner);

    expect(found.map((r) => r.name)).toEqual(["policy"]);
    expect(fs.readFileSync(found[0].source, "utf-8")).toBe("BASE POLICY");
  });
});
