import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { describe, expect, it } from "vitest";

import { CA_BUNDLE_VARS, stdioServerEnv } from "./stdioEnv";

const source = {
  HOME: "/home/u",
  Https_Proxy: "http://proxy:3128",
  SECRET_TOKEN: "never",
};
const context = {
  source,
  commonNames: ["HOME"],
  platform: "win32" as const,
};

describe("stdioServerEnv", () => {
  it("hands over only the common variables when nothing is set", () => {
    expect(stdioServerEnv({}, context)).toEqual({ HOME: "/home/u" });
  });

  it("passes the named variables, ignoring case on Windows only", () => {
    const options = { envPassthrough: ["HTTPS_PROXY", "NOT_THERE"] };
    expect(stdioServerEnv(options, context)).toEqual({
      HOME: "/home/u",
      HTTPS_PROXY: "http://proxy:3128",
    });
    expect(stdioServerEnv(options, { ...context, platform: "linux" })).toEqual({
      HOME: "/home/u",
    });
  });

  it("reads the env file from the working directory, and `env` wins", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stdio-env-"));
    fs.writeFileSync(path.join(dir, ".env"), "A=file\nB=file\n");
    const env = stdioServerEnv(
      { envFile: ".env", env: { B: "set" } },
      { ...context, cwd: dir },
    );
    expect(env).toMatchObject({ A: "file", B: "set" });
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("names the env file it cannot read", () => {
    expect(() => stdioServerEnv({ envFile: "missing.env" }, context)).toThrow(
      /missing\.env/,
    );
  });

  it("puts a CA bundle in the variables nothing else set", () => {
    const env = stdioServerEnv(
      {
        env: { SSL_CERT_FILE: "mine.pem" },
        requestOptions: { caBundlePath: ["corp.pem", "other.pem"] },
      },
      context,
    );
    expect(env.SSL_CERT_FILE).toBe("mine.pem");
    for (const name of CA_BUNDLE_VARS.filter((n) => n !== "SSL_CERT_FILE")) {
      expect(env[name]).toBe("corp.pem");
    }
  });
});
