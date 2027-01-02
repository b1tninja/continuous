import { DEFAULT_INHERITED_ENV_VARS } from "@modelcontextprotocol/sdk/client/stdio.js";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  deleteEnvVar,
  envNameKey,
  getEnvVar,
  mergeEnv,
  SDK_WINDOWS_ENV_NAMES,
  setEnvVar,
  withSdkEnvNames,
} from "./envNames";
import MCPConnection from "./MCPConnection";
import { stdioServerEnv } from "./stdioEnv";
import {
  clearSystemCaSupportCache,
  nodeSupportsSystemCa,
  withSystemCaNodeOption,
} from "./stdioSystemCa";

vi.mock("../../util/shellPath", () => ({
  getEnvPathFromUserShell: vi.fn().mockResolvedValue(undefined),
}));

const named = (env: Record<string, string>, name: string) =>
  Object.keys(env).filter((k) => k.toLowerCase() === name.toLowerCase());

describe("environment variable names", () => {
  it("ignore case on Windows", () => {
    const env: Record<string, string> = { Path: "a", Other: "o" };
    expect(envNameKey("Path", "win32")).toBe(envNameKey("PATH", "win32"));
    expect(getEnvVar(env, "PATH", "win32")).toBe("a");
    setEnvVar(env, "PATH", "b", "win32");
    expect(env).toEqual({ PATH: "b", Other: "o" });
    deleteEnvVar(env, "path", "win32");
    expect(env).toEqual({ Other: "o" });
    expect(getEnvVar(env, "PATH", "win32")).toBeUndefined();
    // Of two spellings, the one Node would pass on
    expect(getEnvVar({ Path: "a", PATH: "b" }, "path", "win32")).toBe("b");
  });

  it("keep their case elsewhere", () => {
    const env: Record<string, string> = { Path: "a" };
    expect(getEnvVar(env, "PATH", "linux")).toBeUndefined();
    setEnvVar(env, "PATH", "b", "linux");
    expect(env).toEqual({ Path: "a", PATH: "b" });
    deleteEnvVar(env, "path", "linux");
    expect(env).toEqual({ Path: "a", PATH: "b" });
    deleteEnvVar(env, "PATH", "linux");
    expect(env).toEqual({ Path: "a" });
  });

  it("let the later of two merged environments win on Windows", () => {
    const base = { Path: "host", Keep: "k" };
    expect(mergeEnv(base, { path: "mine" }, "win32")).toEqual({
      Keep: "k",
      path: "mine",
    });
    expect(mergeEnv(base, { path: "mine" }, "linux")).toEqual({
      ...base,
      path: "mine",
    });
  });

  it("spell what the SDK adds as the SDK does, on Windows only", () => {
    const env = { temp: "C:\\mine", Other: "o" };
    expect(withSdkEnvNames(env, "win32")).toEqual({
      TEMP: "C:\\mine",
      Other: "o",
    });
    expect(env).toEqual({ temp: "C:\\mine", Other: "o" });
    expect(withSdkEnvNames(env, "linux")).toBe(env);
  });

  it.runIf(process.platform === "win32")(
    "know every variable the SDK adds on Windows",
    () => {
      expect(SDK_WINDOWS_ENV_NAMES).toEqual(
        expect.arrayContaining(DEFAULT_INHERITED_ENV_VARS),
      );
    },
  );

  it("let `env` win over the env file whatever the order of spellings", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "env-names-"));
    try {
      fs.writeFileSync(path.join(dir, "s.env"), "MODE=file\n");
      const env = stdioServerEnv(
        { envPassthrough: ["mode"], envFile: "s.env", env: { mode: "set" } },
        {
          cwd: dir,
          commonNames: [],
          source: { MODE: "host" },
          platform: "win32",
        },
      );
      expect(env).toEqual({ mode: "set" });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("NODE_OPTIONS spelled in another case", () => {
  afterEach(() => clearSystemCaSupportCache());

  it("is kept and extended on Windows", () => {
    const env = { node_options: "--trace-warnings" };
    expect(withSystemCaNodeOption(env, true, true, "win32")).toEqual({
      NODE_OPTIONS: "--trace-warnings --use-system-ca",
    });
    expect(env).toEqual({ node_options: "--trace-warnings" });
  });

  it("is left alone on Windows when it names the flag", () => {
    const env = { Node_Options: "--use-system-ca" };
    expect(withSystemCaNodeOption(env, true, true, "win32")).toBe(env);
  });

  it("is another variable elsewhere", () => {
    expect(
      withSystemCaNodeOption(
        { node_options: "--trace-warnings" },
        true,
        true,
        "linux",
      ),
    ).toEqual({
      node_options: "--trace-warnings",
      NODE_OPTIONS: "--use-system-ca",
    });
  });

  it("is remembered per PATH however PATH is spelled on Windows", async () => {
    // Probed under PATH, the only spelling a Linux host finds `node` by
    const found = nodeSupportsSystemCa({ PATH: process.env.PATH }, "win32");
    expect(nodeSupportsSystemCa({ path: process.env.PATH }, "win32")).toBe(
      found,
    );
    expect(await found).toBe(true);
  }, 20_000);
});

describe("the environment a connection starts its server with", () => {
  const original = process.platform;
  afterEach(() => {
    Object.defineProperty(process, "platform", { value: original });
  });

  async function envOn(
    platform: NodeJS.Platform,
    env: Record<string, string>,
  ): Promise<Record<string, string>> {
    const conn = new MCPConnection({
      name: "s",
      id: "s",
      type: "stdio",
      command: "server",
      env,
      requestOptions: { useSystemCa: true },
    });
    Object.defineProperty(process, "platform", { value: platform });
    const transport = await (conn as any).constructStdioTransport(conn.options);
    return transport._serverParams.env;
  }

  it("holds one PATH and one NODE_OPTIONS on Windows", async () => {
    const env = await envOn("win32", {
      Path: "C:\\mine",
      node_options: "--trace-warnings",
      temp: "C:\\scratch",
    });
    expect(named(env, "PATH")).toEqual(["PATH"]);
    expect(env.PATH).toBe(process.env.PATH);
    expect(named(env, "NODE_OPTIONS")).toEqual(["NODE_OPTIONS"]);
    expect(env.NODE_OPTIONS).toBe("--trace-warnings --use-system-ca");
    expect(env.TEMP).toBe("C:\\scratch");
  }, 20_000);

  it("keeps variables of another case apart elsewhere", async () => {
    const env = await envOn("linux", {
      Path: "/mine",
      node_options: "--trace-warnings",
    });
    expect(env).toMatchObject({
      Path: "/mine",
      PATH: process.env.PATH,
      node_options: "--trace-warnings",
      NODE_OPTIONS: "--use-system-ca",
    });
  }, 20_000);

  it.runIf(original === "win32")(
    "reaches the server with the person's own values",
    async () => {
      const conn = new MCPConnection({
        name: "s",
        id: "s",
        type: "stdio",
        command: process.execPath,
        args: [
          "-e",
          "console.error('SEEN[' + process.env.NODE_OPTIONS + '|' + process.env.TEMP + ']'); process.exitCode = 1",
        ],
        env: { node_options: "--trace-warnings", temp: "C:\\scratch-dir" },
        requestOptions: { useSystemCa: true },
      });
      try {
        await conn.connectClient(true, new AbortController().signal);
        expect(conn.errors.join("\n")).toContain(
          "SEEN[--trace-warnings --use-system-ca|C:\\scratch-dir]",
        );
      } finally {
        await conn.dispose();
      }
    },
    30_000,
  );
});
