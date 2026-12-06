import { execFileSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";

import type { SessionEnvironment } from "core/index.js";
import type { ChatCompletionMessageParam } from "openai/resources.mjs";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import {
  environmentDisclosure,
  prepareRequestEnvironment,
  resetEnvironmentContextBlock,
  withEnvironmentBlock,
} from "./environmentContext.js";
import { getCurrentSession, startNewSession } from "./session.js";

/*
 * A resumed CLI session in another folder (ENV33): the first bytes stay the
 * session's, and the folder and git facts of the folder it goes on in are
 * told once, in a notice on the message that continues the conversation. A
 * resume in the same folder keeps the saved bytes exactly. Real folders and
 * a real git.
 */

const git = (cwd: string, ...args: string[]) =>
  execFileSync(
    "git",
    ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args],
    { cwd, stdio: "pipe" },
  );

let root: string;
let repoA: string;
let repoB: string;
let plain: string;
const startDir = process.cwd();

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "env-resume-"));
  repoA = path.join(root, "acme-api");
  repoB = path.join(root, "other-app");
  plain = path.join(root, "notes-folder");
  for (const d of [repoA, repoB, plain]) fs.mkdirSync(d);
  git(repoA, "init", "-q", "-b", "feature/login");
  git(repoA, "commit", "-q", "--allow-empty", "-m", "start");
  git(repoB, "init", "-q", "-b", "release");
  fs.writeFileSync(path.join(repoB, "new.ts"), "x");
});

afterAll(() => {
  process.chdir(startDir);
  fs.rmSync(root, { recursive: true, force: true });
});

afterEach(() => {
  process.chdir(startDir);
  resetEnvironmentContextBlock();
});

const conversation = (n: number): ChatCompletionMessageParam[] =>
  Array.from({ length: n }, (_, i) => [
    { role: "user" as const, content: `u${i}` },
    { role: "assistant" as const, content: `a${i}` },
  ])
    .flat()
    .slice(0, 2 * n - 1);

const history = (n: number) => conversation(n).map((message) => ({ message }));

/** A session started in `dir`, saved, and resumed in `resumeIn`. */
async function startAndResume(dir: string, resumeIn: string) {
  process.chdir(dir);
  startNewSession();
  await prepareRequestEnvironment(history(1), false);
  const before = {
    first: withEnvironmentBlock(conversation(1))[0].content as string,
    systemLine: environmentDisclosure().systemLine,
    toolSentence: environmentDisclosure().toolSentence,
  };
  const saved: SessionEnvironment = JSON.parse(
    JSON.stringify(getCurrentSession().environment),
  );
  // A new process resumes the saved session
  resetEnvironmentContextBlock();
  process.chdir(resumeIn);
  startNewSession();
  getCurrentSession().environment = saved;
  await prepareRequestEnvironment(history(2), false);
  const after = withEnvironmentBlock(conversation(2));
  return { before, after, saved };
}

describe("a resumed CLI session", () => {
  it("in the same folder keeps the saved bytes exactly, with no notice", async () => {
    const { before, after } = await startAndResume(repoA, repoA);
    expect(after[0].content).toBe(before.first);
    expect(after[2].content).toBe("u1");
    expect(environmentDisclosure().systemLine).toBe(before.systemLine);
    expect(environmentDisclosure().toolSentence).toBe(before.toolSentence);
    expect(getCurrentSession().environment?.notices ?? []).toEqual([]);
  });

  it("in another folder keeps the first bytes and tells the new folder and git once", async () => {
    const { before, after } = await startAndResume(repoA, repoB);
    // The cached prefix of the earlier turns is untouched
    expect(after[0].content).toBe(before.first);
    expect(before.first).toContain("acme-api");
    const notice = after[2].content as string;
    expect(notice.startsWith("u1\n\n")).toBe(true);
    expect(notice).toContain('<context name="environment-update">');
    expect(notice).toContain("continues in another folder");
    expect(notice).toContain("other-app");
    expect(notice).toContain("on branch release");
    expect(notice).toContain("?? new.ts");
    expect(notice).not.toContain("feature/login");
    expect(notice).not.toContain(os.userInfo().username + path.sep);
    // A later request carries it on the same message, and adds no other
    await prepareRequestEnvironment(history(3), false);
    const later = withEnvironmentBlock(conversation(3));
    expect(later[2].content).toBe(notice);
    expect(later[4].content).toBe("u2");
  });

  it("whose branch no longer exists keeps its bytes in the same folder", async () => {
    process.chdir(repoA);
    startNewSession();
    await prepareRequestEnvironment(history(1), false);
    const first = withEnvironmentBlock(conversation(1))[0].content as string;
    const saved = JSON.parse(JSON.stringify(getCurrentSession().environment));
    git(repoA, "checkout", "-q", "--detach");
    git(repoA, "branch", "-q", "-D", "feature/login");
    resetEnvironmentContextBlock();
    startNewSession();
    getCurrentSession().environment = saved;
    await prepareRequestEnvironment(history(2), false);
    const after = withEnvironmentBlock(conversation(2));
    // The block says what was true at the start of the session
    expect(after[0].content).toBe(first);
    expect(first).toContain("on branch feature/login at the start");
    expect(after[2].content).toBe("u1");
  });

  it("in another folder whose branch is gone says there is none", async () => {
    // repoA's branch was deleted above; HEAD is detached
    const { after } = await startAndResume(repoB, repoA);
    const notice = after[2].content as string;
    expect(notice).toContain("acme-api");
    expect(notice).toContain("with no branch checked out");
    expect(notice).not.toContain("release");
  });

  it("in a folder that is not a git repository says so", async () => {
    const { before, after } = await startAndResume(repoB, plain);
    expect(after[0].content).toBe(before.first);
    const notice = after[2].content as string;
    expect(notice).toContain("notes-folder");
    expect(notice).toContain("Git: not a repository");
    expect(notice).not.toContain("on branch");
  });
});
