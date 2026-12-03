import { describe, expect, it } from "vitest";

import { renderEnvironment } from "./environmentPrompt";
import {
  GIT_OUTPUT_CAP,
  GIT_TIMEOUT_MS,
  gatherEnvironment,
  localDayOf,
  nodeGatherDeps,
  osReleaseIds,
  type ExecResult,
  type GatherDeps,
  type GatherInput,
} from "./environmentSnapshot";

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
