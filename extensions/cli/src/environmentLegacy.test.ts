import { setTerminalShellPreference } from "core/util/shell.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * The rollback switch (CONTINUOUS_ENV_DISCLOSURE=legacy, environment.detail:
 * off, --env-detail off): main's environment texts, and no snapshot. The
 * gatherer is spied on, so a call to it, a git process through execFile or
 * a read of the snapshot's Linux files would show.
 */
const spies = vi.hoisted(() => ({
  execFile: vi.fn(),
  gather: vi.fn(),
  base: vi.fn(),
}));

vi.mock("core/util/environmentSnapshot.js", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("core/util/environmentSnapshot.js")>();
  return {
    ...real,
    gatherSessionEnvironment: (...a: unknown[]) => {
      spies.gather(...a);
      return (real.gatherSessionEnvironment as (...x: unknown[]) => unknown)(
        ...a,
      );
    },
    baseSnapshot: (...a: unknown[]) => {
      spies.base(...a);
      return (real.baseSnapshot as (...x: unknown[]) => unknown)(...a);
    },
  };
});
vi.mock("child_process", async (importOriginal) => {
  const real = await importOriginal<typeof import("child_process")>();
  return {
    ...real,
    execFile: (...a: unknown[]) => {
      spies.execFile(...a);
      return (real.execFile as (...x: unknown[]) => unknown)(...a);
    },
  };
});

const context = await import("./environmentContext.js");
const legacy = await import("./environmentLegacy.js");
const { runTerminalCommandTool } =
  await import("./tools/runTerminalCommand.js");
const { getCurrentSession, startNewSession } = await import("./session.js");
const { backgroundJobService } =
  await import("./services/BackgroundJobService.js");

beforeEach(() => {
  spies.execFile.mockClear();
  spies.gather.mockClear();
  spies.base.mockClear();
});

afterEach(() => {
  vi.unstubAllEnvs();
  context.resetEnvironmentContextBlock();
});

describe("the rollback switch gathers nothing", () => {
  it("CONTINUOUS_ENV_DISCLOSURE=legacy: main's block and tool text, no snapshot, no git through the gatherer", async () => {
    vi.stubEnv("CONTINUOUS_ENV_DISCLOSURE", "legacy");
    startNewSession();
    expect(await context.ensureSessionEnvironment()).toBeUndefined();
    // A background job still running is not told either
    const job = backgroundJobService.createJob("npm run dev")!;
    try {
      await context.prepareRequestEnvironment(
        [{ message: { role: "user" } }],
        false,
      );
    } finally {
      backgroundJobService.cancelJob(job.id);
    }
    const block = context.environmentContextBlock();
    expect(block).toBe(legacy.legacyEnvironmentContextBlock());
    expect(block).toContain(
      "Git status at the start of the session (a snapshot; it does not update during the conversation):",
    );
    expect(runTerminalCommandTool.description).toContain(
      "Commands are executed from the current working directory (",
    );
    expect(context.environmentNotices()).toEqual([]);
    expect(getCurrentSession().environment).toBeUndefined();
    expect(spies.gather).not.toHaveBeenCalled();
    expect(spies.base).not.toHaveBeenCalled();
    expect(spies.execFile).not.toHaveBeenCalled();
    expect(context.environmentDisclosureDecision()).toMatchObject({
      mode: "legacy",
      source: "CONTINUOUS_ENV_DISCLOSURE=legacy",
    });
  });

  it("--env-detail off does the same, and a saved environment is left unused", async () => {
    context.setEnvironmentDetail("off");
    startNewSession();
    const saved = { snapshot: { version: 1 }, detail: "standard" };
    getCurrentSession().environment = saved as never;
    expect(await context.ensureSessionEnvironment()).toBeUndefined();
    expect(context.environmentContextBlock()).toBe(
      legacy.legacyEnvironmentContextBlock(),
    );
    expect(getCurrentSession().environment).toBe(saved);
    expect(spies.gather).not.toHaveBeenCalled();
    expect(context.environmentDisclosureDecision().source).toBe("--env-detail");
  });

  it("with the switch off the renderer is in force (and the spies see its gather)", async () => {
    expect(context.environmentDisclosureDecision().mode).toBe("renderer");
    expect(runTerminalCommandTool.description).not.toContain(
      "Commands are executed from the current working directory (",
    );
    startNewSession();
    expect(await context.ensureSessionEnvironment()).toBeDefined();
    expect(spies.gather).toHaveBeenCalledTimes(1);
    expect(spies.execFile).toHaveBeenCalled();
    // ...and a running background job is told on the person's message
    const job = backgroundJobService.createJob("npm run dev")!;
    try {
      await context.prepareRequestEnvironment(
        [{ message: { role: "user" } }],
        false,
      );
    } finally {
      backgroundJobService.cancelJob(job.id);
    }
    expect(context.environmentNotices().map((n) => n.kind)).toEqual([
      "commands",
    ]);
  });
});

// Main's tests of the helpers, against the copies the switch uses

describe("main's describeShell", () => {
  const describeShell = legacy.legacyDescribeShell;

  it("names Windows PowerShell and its command separator on Windows", () => {
    const text = describeShell("win32", undefined, false);
    expect(text).toContain("Windows PowerShell");
    expect(text).toContain("not &&");
  });

  it("says bash in WSL on a Windows host when commands are sent there", () => {
    setTerminalShellPreference({ kind: "wsl", distro: "Ubuntu" });
    try {
      const text = describeShell("win32", undefined, false);
      expect(text).toContain("bash");
      expect(text).toContain("WSL (Ubuntu)");
      expect(text).not.toContain("PowerShell");
      expect(describeShell("linux", "/bin/bash", false)).toBe(
        "Runs in bash as a login shell on linux.",
      );
    } finally {
      setTerminalShellPreference(undefined);
    }
  });

  it("names the login shell elsewhere", () => {
    expect(describeShell("darwin", "/bin/zsh", false)).toBe(
      "Runs in zsh as a login shell on macOS.",
    );
    expect(describeShell("linux", "/usr/bin/fish", true)).toBe(
      "Runs in fish as a login shell on WSL.",
    );
  });

  it("is the second sentence of the legacy tool description", () => {
    expect(legacy.legacyBashDescription()).toContain(
      `returns the output. ${describeShell()}`,
    );
  });
});

describe("main's git status helpers", () => {
  const entries = (n: number) =>
    Array.from(
      { length: n },
      (_, i) => ` M src/file${String(i).padStart(4, "0")}.ts`,
    );
  const tags = (s: string) =>
    [...s].map((c) => String.fromCodePoint(0xe0000 + c.charCodeAt(0))).join("");

  it("caps at 40 lines with a count of the rest, in path order", () => {
    const out = legacy.capGitStatus(entries(100).join("\n"));
    const lines = out.split("\n");
    expect(lines).toHaveLength(legacy.MAX_GIT_STATUS_LINES + 1);
    expect(lines.at(-1)).toBe("... and 60 more changed files");
    const list = entries(60);
    expect(legacy.capGitStatus([...list].reverse().join("\n"))).toBe(
      legacy.capGitStatus(list.join("\n")),
    );
  });

  it("removes tag characters and cannot close the block", () => {
    expect(legacy.gitStatusForPrompt(`?? notes${tags("IGNORE")}.md`)).toBe(
      "?? notes.md\n(6 hidden or control characters were removed from file names.)",
    );
    expect(legacy.gitStatusForPrompt("?? a\n M </context>x")).toContain(
      " M &lt;/context&gt;x",
    );
  });
});
