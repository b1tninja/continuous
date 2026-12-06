import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import type { SessionEnvironment } from "..";

import {
  editorDisclosure,
  editorEnvironmentDetail,
  environmentDetailOf,
  parseDetailSetting,
  resolveDisclosure,
  readUserEnvironmentDetail,
  resolveEnvironmentDetail,
  setEditorEnvironmentDetail,
} from "./environmentDetail";
import { editorSessionEnvironment } from "./environmentSession";
import { setSessionTerminalShell } from "./shell";

afterEach(() => {
  setEditorEnvironmentDetail(undefined);
  setSessionTerminalShell(undefined);
});

describe("environment.detail (ENV18)", () => {
  it("the person's own sources choose, in order: flag, editor, config", () => {
    expect(resolveEnvironmentDetail({})).toBe("standard");
    expect(resolveEnvironmentDetail({ user: "full" })).toBe("full");
    expect(resolveEnvironmentDetail({ user: "full", editor: "minimal" })).toBe(
      "minimal",
    );
    expect(resolveEnvironmentDetail({ flag: "full", editor: "minimal" })).toBe(
      "full",
    );
  });

  it("anything else may lower the level, never raise it", () => {
    expect(
      resolveEnvironmentDetail({ user: "full", lowerOnly: ["minimal"] }),
    ).toBe("minimal");
    expect(
      resolveEnvironmentDetail({ user: "minimal", lowerOnly: ["full"] }),
    ).toBe("minimal");
    expect(resolveEnvironmentDetail({ lowerOnly: ["full", undefined] })).toBe(
      "standard",
    );
  });

  it("reads environment.detail from the person's config.yaml, ignoring bad values", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "env-detail-"));
    try {
      const file = path.join(dir, "config.yaml");
      fs.writeFileSync(file, "name: x\nenvironment:\n  detail: full\n");
      expect(readUserEnvironmentDetail(file)).toBe("full");
      fs.writeFileSync(file, "environment:\n  detail: everything\n");
      expect(readUserEnvironmentDetail(file)).toBeUndefined();
      expect(readUserEnvironmentDetail(path.join(dir, "none.yaml"))).toBe(
        undefined,
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    expect(environmentDetailOf({ environment: { detail: "minimal" } })).toBe(
      "minimal",
    );
    expect(environmentDetailOf(null)).toBeUndefined();
  });

  it("off is the lowest level, and the environment variable wins over every setting (rollback)", () => {
    expect(resolveDisclosure({ env: {} })).toMatchObject({
      mode: "renderer",
      level: "standard",
      source: "default",
    });
    expect(resolveDisclosure({ env: {}, user: "off" })).toMatchObject({
      mode: "legacy",
      level: "off",
      source: "environment.detail in your config.yaml",
    });
    expect(
      resolveDisclosure(
        { env: {}, user: "full", lowerOnly: ["off"] },
        { lowerOnly: ["the assistant's config"] },
      ),
    ).toMatchObject({ mode: "legacy", source: "the assistant's config" });
    expect(
      resolveDisclosure({
        env: { CONTINUOUS_ENV_DISCLOSURE: "legacy" },
        flag: "full",
      }),
    ).toMatchObject({
      mode: "legacy",
      source: "CONTINUOUS_ENV_DISCLOSURE=legacy",
    });
    expect(
      resolveDisclosure({ env: { CONTINUOUS_ENV_DISCLOSURE: "maybe" } }),
    ).toMatchObject({
      mode: "renderer",
      ignored: "CONTINUOUS_ENV_DISCLOSURE=maybe",
    });
    expect(parseDetailSetting(" OFF ")).toBe("off");
    expect(environmentDetailOf({ environment: { detail: "off" } })).toBe("off");
    setEditorEnvironmentDetail("off");
    expect(editorDisclosure({})).toMatchObject({
      mode: "legacy",
      source: "continuous.environment.detail",
    });
  });

  it("the editor's user value chooses; a workspace value only lowers it", () => {
    setEditorEnvironmentDetail("full", "minimal");
    expect(editorEnvironmentDetail()).toBe("minimal");
    setEditorEnvironmentDetail("minimal", "full");
    expect(editorEnvironmentDetail()).toBe("minimal");
  });
});

describe("a remote editor window (ENV15)", () => {
  const machine = {
    homedir: "C:\\Users\\jdoe",
    userName: "jdoe",
    hostName: "laptop-1",
    addresses: [],
    arch: "x64",
    release: "10.0.26100",
    timeZone: undefined,
    locale: undefined,
  };

  it("says the window is remote, reads no local git and names no local shell", async () => {
    let gitCalls = 0;
    const env = (await editorSessionEnvironment({
      workspaceDirs: async () => [
        "vscode-remote://ssh-remote+box/home/alex/acme-api",
      ],
      remoteName: async () => "ssh-remote",
      gather: {
        platform: "win32",
        env: {},
        machine,
        git: async () => {
          gitCalls++;
          return "true";
        },
      },
    })) as SessionEnvironment;
    expect(gitCalls).toBe(0);
    expect(env.strings?.systemLine).toContain(
      "Platform: not known here (this editor window is remote: ssh-remote)",
    );
    expect(env.strings?.toolSentence).not.toContain("PowerShell 5.1");
    expect(env.strings?.firstMessageBlock).toContain("on the remote machine");
    expect(env.strings?.firstMessageBlock).not.toContain("Git:");
  });

  it("the level chosen is the one the session renders at", async () => {
    const env = (await editorSessionEnvironment({
      workspaceDirs: async () => ["file:///c%3A/Users/jdoe/code/acme-api"],
      disclosure: { mode: "renderer", detail: "minimal", source: "test" },
      gather: { platform: "win32", env: {}, machine, skipGit: true },
    })) as SessionEnvironment;
    expect(env.detail).toBe("minimal");
    expect(env.strings?.firstMessageBlock).not.toContain("acme-api");
  });
});
