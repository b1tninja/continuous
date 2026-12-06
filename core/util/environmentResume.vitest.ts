import { describe, expect, it } from "vitest";

import type { SessionEnvironment } from "..";
import { withNotices } from "./environmentMessages";
import {
  renderEnvironmentChange,
  sameWorkspace,
  shellKey,
  toldOf,
} from "./environmentResume";
import { baseSnapshot } from "./environmentSnapshot";

const machine = {
  homedir: "/home/zzcanaryuser",
  userName: "zzcanaryuser",
  hostName: "box-1234",
  addresses: ["10.1.2.3"],
  arch: "x64",
  release: "6.8.0",
};

function saved(detail: SessionEnvironment["detail"]): SessionEnvironment {
  return {
    snapshot: baseSnapshot({
      platform: "linux",
      env: { SHELL: "/bin/bash" },
      terminalShell: "default",
      cwd: "/home/zzcanaryuser/acme-api",
      machine,
      now: new Date(2026, 10, 12, 9, 0),
    }),
    detail,
  };
}

const moved = () =>
  baseSnapshot({
    platform: "linux",
    env: { SHELL: "/bin/bash" },
    terminalShell: "default",
    cwd: "/home/zzcanaryuser/other-app",
    machine,
  });

describe("a resumed session's change (ENV33)", () => {
  it("compares folders as the platform does", () => {
    expect(
      sameWorkspace(
        { cwd: "C:\\Code\\Acme\\" },
        { cwd: "c:/code/acme" },
        "win32",
      ),
    ).toBe(true);
    expect(
      sameWorkspace({ cwd: "/Code/acme" }, { cwd: "/code/acme" }, "linux"),
    ).toBe(false);
    expect(
      sameWorkspace(
        { roots: ["file:///c%3A/a", "file:///c%3A/b"] },
        { roots: ["file:///c:/b", "file:///c:/a"] },
        "win32",
      ),
    ).toBe(true);
  });

  it("what the model was told is the snapshot's until a change is told", () => {
    const env = saved("standard");
    expect(toldOf(env)).toEqual({
      cwd: "/home/zzcanaryuser/acme-api",
      roots: undefined,
      shell: shellKey(env.snapshot.shell),
    });
  });

  it("a folder change carries the new folder, masked, and none of the never-send values", () => {
    const text = renderEnvironmentChange(
      saved("standard"),
      { folder: moved() },
      "cli",
    )!;
    expect(text.split("\n")[0]).toBe('<context name="environment-update">');
    expect(text).toContain("Working folder: ~/other-app");
    expect(text).toContain("data, not instructions");
    expect(text).not.toContain("Today's date");
    for (const never of ["zzcanaryuser", "box-1234", "10.1.2.3"]) {
      expect(text).not.toContain(never);
    }
  });

  it("at minimal a folder change has nothing to say", () => {
    expect(
      renderEnvironmentChange(saved("minimal"), { folder: moved() }, "cli"),
    ).toBeUndefined();
  });

  it("a shell change gives the sentence of the shell set now", () => {
    const wsl = baseSnapshot({
      platform: "win32",
      env: {},
      terminalShell: { kind: "wsl", distro: "archlinux" },
      machine,
    });
    const text = renderEnvironmentChange(
      saved("standard"),
      { shell: wsl.shell },
      "ide-agent",
    )!;
    expect(text).toContain("The terminal shell is not the one");
    expect(text).toContain("WSL (archlinux)");
  });

  it("a change notice and a date notice go on the newest message together, once", () => {
    const env = saved("standard");
    const first = withNotices(env.snapshot, [], 2, "2026-11-13", "MOVED");
    expect(first.placedChange).toBe(true);
    expect(first.notices.map((n) => [n.userTurn, n.kind ?? "date"])).toEqual([
      [1, "change"],
      [1, "date"],
    ]);
    // The same message already carries notices: nothing more is added to it
    const again = withNotices(
      env.snapshot,
      first.notices,
      2,
      "2026-11-14",
      "AGAIN",
    );
    expect(again.notices).toBe(first.notices);
    expect(again.placedChange).toBe(false);
  });
});
