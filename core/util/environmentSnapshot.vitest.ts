import { describe, expect, it } from "vitest";

import { renderEnvironment } from "./environmentPrompt";
import {
  GIT_OUTPUT_CAP,
  GIT_TIMEOUT_MS,
  baseSnapshot,
  frozenTerminalShell,
  gatherEnvironment,
  gatherSessionEnvironment,
  isEnvironmentSnapshot,
  localDayOf,
  localFolderOf,
  nodeGatherDeps,
  osReleaseIds,
  parseEnvDetail,
  sessionShellSources,
  type ExecResult,
  type GatherDeps,
  type GatherInput,
  type SessionGatherInput,
} from "./environmentSnapshot";
import { secretCases } from "./secretScan/fixtures";

const BASH: GatherInput["shell"] = {
  executionShell: { kind: "bash", source: "spawned", label: "bash" },
  executable: "/bin/bash",
};

function deps(overrides: Partial<GatherDeps> = {}): GatherDeps {
  return {
    platform: "linux",
    arch: "x64",
    release: "6.8.0",
    homedir: "/home/alex",
    userName: "alex",
    hostName: "alex-desktop",
    env: {},
    now: () => new Date(2026, 10, 12, 9, 30),
    readText: async () => undefined,
    exec: async () => ({ ok: false, stdout: "", timedOut: false }),
    ...overrides,
  };
}

function gitExec(answers: Record<string, ExecResult>): GatherDeps["exec"] {
  return async (_file, args) =>
    answers[args.join(" ")] ?? { ok: false, stdout: "", timedOut: false };
}

const ok = (stdout: string): ExecResult => ({
  ok: true,
  stdout,
  timedOut: false,
});

describe("gatherEnvironment", () => {
  it("reads git through execFile arguments with a time limit and a cap", async () => {
    const calls: unknown[][] = [];
    const snapshot = await gatherEnvironment(
      deps({
        exec: async (file, args, options) => {
          calls.push([file, [...args], options]);
          return args[0] === "rev-parse" ? ok("true\n") : ok("main\n");
        },
      }),
      { cwd: "/home/alex/proj", shell: BASH },
    );
    expect(snapshot.git?.isRepo).toBe(true);
    expect(calls.map((c) => c[1])).toEqual([
      ["rev-parse", "--is-inside-work-tree"],
      ["branch", "--show-current"],
      ["status", "--porcelain", "-z"],
      ["remote", "get-url", "origin"],
      ["config", "user.name"],
      ["config", "user.email"],
    ]);
    for (const c of calls) {
      expect(c[0]).toBe("git");
      expect(c[2]).toMatchObject({
        cwd: "/home/alex/proj",
        timeoutMs: GIT_TIMEOUT_MS,
        maxBytes: GIT_OUTPUT_CAP,
      });
    }
  });

  it("records the branch and the NUL-separated status", async () => {
    const snapshot = await gatherEnvironment(
      deps({
        exec: gitExec({
          "rev-parse --is-inside-work-tree": ok("true\n"),
          "branch --show-current": ok("feature/x\n"),
          "status --porcelain -z": ok(" M a.ts\0?? b.ts\0"),
        }),
      }),
      { cwd: "/w", shell: BASH },
    );
    expect(snapshot.git).toEqual({
      isRepo: true,
      branch: "feature/x",
      statusZ: " M a.ts\0?? b.ts\0",
      statusTimedOut: undefined,
    });
  });

  it("says not a repository, and runs nothing else, outside one", async () => {
    let calls = 0;
    const snapshot = await gatherEnvironment(
      deps({
        exec: async () => {
          calls++;
          return { ok: false, stdout: "", timedOut: false };
        },
      }),
      { cwd: "/w", shell: BASH },
    );
    expect(snapshot.git).toEqual({ isRepo: false });
    expect(calls).toBe(1);
  });

  it("keeps the status timeout and leaves the status out", async () => {
    const snapshot = await gatherEnvironment(
      deps({
        exec: gitExec({
          "rev-parse --is-inside-work-tree": ok("true"),
          "branch --show-current": ok(""),
          "status --porcelain -z": { ok: false, stdout: "", timedOut: true },
        }),
      }),
      { cwd: "/w", shell: BASH },
    );
    expect(snapshot.git).toMatchObject({
      isRepo: true,
      statusZ: undefined,
      statusTimedOut: true,
    });
    expect(snapshot.git?.branch).toBeUndefined();
  });

  it("has no git facts without a working folder", async () => {
    const snapshot = await gatherEnvironment(deps(), { shell: BASH });
    expect(snapshot.git).toBeUndefined();
  });

  it("survives every read throwing", async () => {
    const boom = async () => {
      throw new Error("boom");
    };
    const snapshot = await gatherEnvironment(
      deps({ readText: boom, exec: boom }),
      { cwd: "/w", shell: BASH },
    );
    expect(snapshot.git).toEqual({ isRepo: false });
    expect(snapshot.shell.userland?.value).toBe("gnu");
  });

  it("detects Alpine, a container and WSL from the files it reads", async () => {
    const files: Record<string, string> = {
      "/etc/os-release": 'ID=alpine\nID_LIKE="busybox"\n',
      "/proc/version": "Linux version 5.15 microsoft-standard-WSL2",
      "/proc/1/cgroup": "0::/docker/abc",
      "/.dockerenv": "",
    };
    const snapshot = await gatherEnvironment(
      deps({ readText: async (p) => files[p] }),
      { shell: BASH },
    );
    expect(snapshot.shell.userland?.value).toBe("busybox");
    expect(snapshot.shell.containerHint?.inContainer.value).toBe("yes");
    expect(snapshot.shell.containerHint?.markers).toEqual(
      expect.arrayContaining(["/.dockerenv", "/proc/1/cgroup"]),
    );
    expect(snapshot.shell.hostWsl?.value).toBe("yes");
  });

  it("reads no Linux files on Windows", async () => {
    const read: string[] = [];
    const snapshot = await gatherEnvironment(
      deps({
        platform: "win32",
        homedir: "C:\\Users\\alex",
        readText: async (p) => {
          read.push(p);
          return undefined;
        },
      }),
      {
        shell: {
          executionShell: {
            kind: "powershell",
            source: "spawned",
            label: "Windows PowerShell 5.1",
          },
          executable: "powershell.exe",
        },
      },
    );
    expect(read).toEqual([]);
    expect(snapshot.shell.os.value).toBe("windows");
    expect(snapshot.shell.hostWsl).toBeUndefined();
  });

  it("does not claim the OS of a remote window", async () => {
    const snapshot = await gatherEnvironment(deps(), {
      remoteName: "ssh-remote",
      shell: {
        executionShell: { kind: "unknown", source: "terminal", label: "?" },
      },
    });
    expect(snapshot.shell.os.value).toBe("unknown");
    expect(snapshot.shell.remote?.name).toBe("ssh-remote");
  });

  it("takes the local day, not the UTC day, and carries the host name as never-send", async () => {
    // 23:30 local on the 12th is already the 13th in UTC on a +2 machine, and the reverse.
    const late = new Date(2026, 10, 12, 23, 30);
    expect(localDayOf(late)).toBe("2026-11-12");
    const snapshot = await gatherEnvironment(deps({ now: () => late }), {
      shell: BASH,
    });
    expect(snapshot.localDay).toBe("2026-11-12");
    expect(snapshot.neverSend).toEqual({ hostName: "alex-desktop" });
  });

  it("renders without the host name or the account name", async () => {
    const snapshot = await gatherEnvironment(
      deps({
        exec: gitExec({
          "rev-parse --is-inside-work-tree": ok("true"),
          "branch --show-current": ok("alex-desktop-fix"),
          "status --porcelain -z": ok(" M /home/alex/secret.txt\0"),
        }),
      }),
      { cwd: "/home/alex/proj", shell: BASH },
    );
    const out = renderEnvironment(snapshot, {
      surface: "cli",
      detail: "standard",
    });
    const text = [out.systemLine, out.toolSentence, out.firstMessageBlock].join(
      "\n",
    );
    expect(text).not.toContain("/home/alex");
    expect(text).not.toMatch(/alex-desktop(?!-fix)/);
    expect(text).toContain("~/proj");
  });
});

describe("osReleaseIds", () => {
  it("reads ID and ID_LIKE, quoted or not", () => {
    expect(osReleaseIds('NAME="x"\nID=ubuntu\nID_LIKE="debian foo"\n')).toEqual(
      ["ubuntu", "debian", "foo"],
    );
    expect(osReleaseIds(undefined)).toEqual([]);
  });
});

describe("nodeGatherDeps", () => {
  it("runs git without a shell and reads a real file", async () => {
    const d = nodeGatherDeps();
    expect(d.platform).toBe(process.platform);
    const result = await d.exec("git", ["--version"], {
      cwd: process.cwd(),
      timeoutMs: GIT_TIMEOUT_MS,
      maxBytes: GIT_OUTPUT_CAP,
    });
    expect(result.stdout).toMatch(/^git version/);
    expect(await d.readText("/no/such/file/anywhere")).toBeUndefined();
  });
});

// The session layer (the CLI and the editor): the executor from the shell
// settings, the machine replaced for the test.

// Assembled by the fixtures, so no token-shaped literal sits in this file
const PAT = secretCases().find((c) => c.ruleId === "github-pat")!.value;

const MACHINE: SessionGatherInput["machine"] = {
  homedir: "C:\\Users\\zzcanaryuser",
  userName: "zzcanaryuser",
  hostName: "build-host-77",
  addresses: ["10.20.30.40"],
  arch: "x64",
  release: "10.0.26100",
  timeZone: "Europe/Berlin",
  locale: "de-DE",
};

const WIN: SessionGatherInput = {
  platform: "win32",
  env: {},
  terminalShell: "default",
  cwd: "C:\\Users\\zzcanaryuser\\code\\acme-api",
  machine: MACHINE,
  now: new Date(2026, 10, 12, 9, 30),
};

/** A fake git: answers by the first two arguments, records calls. */
function fakeGit(answers: Record<string, string | Error>) {
  const calls: string[] = [];
  const git = async (args: string[], cwd: string) => {
    calls.push(`${cwd}: ${args.join(" ")}`);
    const a = answers[args.slice(0, 2).join(" ")];
    if (a === undefined) throw new Error(`no answer for ${args.join(" ")}`);
    if (a instanceof Error) throw a;
    return a;
  };
  return { git, calls };
}

const REPO = {
  "rev-parse --is-inside-work-tree": "true\n",
  "branch --show-current": "feature/login\n",
  "status --porcelain": " M src/app.ts\0?? notes/todo.md\0",
  "remote get-url": `https://${PAT}@github.com/acme/api.git\n`,
  "config user.name": "Alex Example\n",
  "config user.email": "alex@example.com\n",
};

describe("gatherSessionEnvironment (ENV6)", () => {
  it("reads git once with -z and fills the never-send list", async () => {
    const { git, calls } = fakeGit(REPO);
    const s = await gatherSessionEnvironment({ ...WIN, git });
    expect(calls).toContain(`${WIN.cwd}: status --porcelain -z`);
    expect(s.git).toEqual({
      isRepo: true,
      branch: "feature/login",
      statusZ: " M src/app.ts\0?? notes/todo.md\0",
      remoteUrl: REPO["remote get-url"].trim(),
    });
    expect(s.neverSend).toEqual({
      hostName: "build-host-77",
      addresses: ["10.20.30.40"],
      gitUserName: "Alex Example",
      gitUserEmail: "alex@example.com",
    });
    expect(s.localDay).toBe("2026-11-12");
    expect(s.shell.shell.label).toBe("Windows PowerShell 5.1");
    expect(isEnvironmentSnapshot(s)).toBe(true);
  });

  it("the rendered block carries the masked folder and none of the never-send values", async () => {
    const { git } = fakeGit(REPO);
    const s = await gatherSessionEnvironment({ ...WIN, git });
    const d = renderEnvironment(s, { surface: "cli", detail: "full" });
    const all = [d.systemLine, d.toolSentence, d.firstMessageBlock].join("\n");
    for (const never of [
      "zzcanaryuser",
      "build-host-77",
      "10.20.30.40",
      "Alex Example",
      "alex@example.com",
      PAT,
    ]) {
      expect(all).not.toContain(never);
    }
    expect(d.firstMessageBlock).toContain(" M src/app.ts\n?? notes/todo.md");
  });

  it("a folder that is not a repository says so and reads no more", async () => {
    const { git, calls } = fakeGit({
      "rev-parse --is-inside-work-tree": new Error("not a git repository"),
    });
    const s = await gatherSessionEnvironment({ ...WIN, git });
    expect(s.git).toEqual({ isRepo: false });
    expect(calls).toHaveLength(1);
  });

  it("a status call that times out is recorded, not thrown", async () => {
    const slow = Object.assign(new Error("timed out"), { killed: true });
    const { git } = fakeGit({ ...REPO, "status --porcelain": slow });
    const s = await gatherSessionEnvironment({ ...WIN, git });
    expect(s.git?.statusTimedOut).toBe(true);
    expect(s.git?.statusZ).toBeUndefined();
    expect(
      renderEnvironment(s, { surface: "cli", detail: "standard" })
        .firstMessageBlock,
    ).toContain("not read (git took too long)");
  });

  it("the real git runner stops after the time limit", async () => {
    const started = Date.now();
    const s = await gatherSessionEnvironment({
      ...WIN,
      cwd: process.cwd(),
      timeoutMs: 1,
    });
    expect(Date.now() - started).toBeLessThan(5000);
    expect(s.git).toBeDefined();
  });

  it("a remote window reads no local git", async () => {
    const { git, calls } = fakeGit(REPO);
    const s = await gatherSessionEnvironment({
      ...WIN,
      remoteName: "ssh-remote",
      roots: ["vscode-remote://ssh-remote+box/home/alex/acme-api"],
      cwd: undefined,
      git,
    });
    expect(calls).toHaveLength(0);
    expect(s.git).toBeUndefined();
    expect(s.shell.shell).toEqual({
      kind: "unknown",
      source: "terminal",
      label: "the shell of the editor's terminal (ssh-remote)",
    });
  });

  it("git runs in the first local workspace folder of an editor", async () => {
    const { git, calls } = fakeGit(REPO);
    await gatherSessionEnvironment({
      ...WIN,
      cwd: undefined,
      roots: ["file:///c%3A/code/acme-api"],
      git,
    });
    expect(calls[0]).toBe("c:/code/acme-api: rev-parse --is-inside-work-tree");
  });
});

describe("the shell half", () => {
  const shellOf = (input: SessionGatherInput) =>
    sessionShellSources(input).executionShell;

  it("names the shell the executor starts, never a label it reads", () => {
    expect(shellOf({ platform: "win32", env: {} })).toEqual({
      kind: "powershell",
      source: "spawned",
      label: "Windows PowerShell 5.1",
    });
    expect(
      shellOf({
        platform: "win32",
        env: {},
        terminalShell: { kind: "wsl", distro: "archlinux" },
      }),
    ).toEqual({ kind: "bash", source: "spawned", label: "bash in WSL" });
    expect(
      shellOf({
        platform: "linux",
        env: {},
        terminalShell: { kind: "container" },
      }).label,
    ).toBe("bash in a container");
    expect(shellOf({ platform: "darwin", env: { SHELL: "/bin/zsh" } })).toEqual(
      { kind: "zsh", source: "spawned", label: "zsh" },
    );
    expect(shellOf({ remoteName: "local" }).source).toBe("spawned");
  });

  it("the base snapshot renders the same S0 and S1 bytes as the gathered one", async () => {
    const { git } = fakeGit(REPO);
    // An Alpine container: the facts read from files must agree in both halves
    const alpine: SessionGatherInput = {
      ...WIN,
      platform: "linux",
      env: { SHELL: "/bin/sh" },
      cwd: "/home/zzcanaryuser/code/acme-api",
      machine: { ...MACHINE, homedir: "/home/zzcanaryuser" },
      files: {
        "/etc/os-release": "ID=alpine\n",
        "/etc/alpine-release": "3.20\n",
        "/.dockerenv": "",
      },
    };
    for (const input of [WIN, alpine]) {
      const full = await gatherSessionEnvironment({ ...input, git });
      const base = baseSnapshot(input);
      for (const surface of ["cli", "ide-agent"] as const) {
        const a = renderEnvironment(full, { surface, detail: "standard" });
        const b = renderEnvironment(base, { surface, detail: "standard" });
        expect(b.systemLine).toBe(a.systemLine);
        expect(b.toolSentence).toBe(a.toolSentence);
        expect(b.hash).toBe(a.hash);
      }
    }
  });

  it("freezes the executor the snapshot names (ENV13)", () => {
    const wsl = baseSnapshot({
      ...WIN,
      terminalShell: { kind: "wsl", distro: "archlinux" },
    });
    expect(frozenTerminalShell(wsl)).toEqual({
      kind: "wsl",
      distro: "archlinux",
    });
    const box = baseSnapshot({
      ...WIN,
      terminalShell: { kind: "container", runtime: "podman", image: "node:22" },
    });
    expect(frozenTerminalShell(box)).toEqual({
      kind: "container",
      runtime: "podman",
      image: "node:22",
    });
    expect(frozenTerminalShell(baseSnapshot(WIN))).toBe("default");
  });
});

describe("helpers", () => {
  it("localDayOf is the local day, not the UTC one", () => {
    expect(localDayOf(new Date(2026, 0, 2, 0, 5))).toBe("2026-01-02");
    expect(localDayOf(new Date(2026, 11, 31, 23, 55))).toBe("2026-12-31");
  });

  it("parseEnvDetail accepts the three levels only", () => {
    expect(parseEnvDetail("FULL")).toBe("full");
    expect(parseEnvDetail(" minimal ")).toBe("minimal");
    expect(parseEnvDetail("everything")).toBeUndefined();
    expect(parseEnvDetail(3)).toBeUndefined();
  });

  it("localFolderOf reads file URIs and refuses other schemes", () => {
    expect(localFolderOf("/home/a/p")).toBe("/home/a/p");
    expect(localFolderOf("file:///home/a/my%20p")).toBe("/home/a/my p");
    expect(localFolderOf("file:///C:/code/x")).toBe("C:/code/x");
    expect(localFolderOf("vscode-remote://ssh-remote+h/p")).toBeUndefined();
  });

  it("isEnvironmentSnapshot refuses other shapes", () => {
    expect(isEnvironmentSnapshot(undefined)).toBe(false);
    expect(isEnvironmentSnapshot({ version: 2 })).toBe(false);
    expect(isEnvironmentSnapshot(baseSnapshot(WIN))).toBe(true);
  });
});
