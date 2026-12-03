import { describe, expect, it } from "vitest";

import {
  MCP_REMOTE_FALLBACK_ENV,
  mcpRemoteArgs,
  mcpRemoteDecision,
  mcpRemoteFallbackAllowed,
  mcpRemoteOffWarning,
  mcpRemoteRunningWarning,
  McpSignInNotAllowedError,
  signInWarnings,
} from "./mcpRemoteFallback.js";

describe("mcpRemoteFallbackAllowed", () => {
  it("is off unless the person turned it on", () => {
    for (const value of [undefined, "", " ", "0", "off", "false", "no", "2"]) {
      expect(
        mcpRemoteFallbackAllowed({ [MCP_REMOTE_FALLBACK_ENV]: value }),
      ).toBe(false);
    }
    expect(mcpRemoteFallbackAllowed({})).toBe(false);
  });

  it("is on for 1, on, true and yes", () => {
    for (const value of ["1", "on", "true", "yes", " TRUE ", "Yes"]) {
      expect(
        mcpRemoteFallbackAllowed({ [MCP_REMOTE_FALLBACK_ENV]: value }),
      ).toBe(true);
    }
  });
});

describe("mcpRemoteDecision", () => {
  it("leaves an error that is not about authentication alone", () => {
    for (const headless of [true, false]) {
      for (const allowed of [true, false]) {
        expect(mcpRemoteDecision({ authError: false, headless, allowed })).toBe(
          "rethrow",
        );
      }
    }
  });

  it("never signs in for a headless run, whatever the setting", () => {
    for (const allowed of [true, false]) {
      expect(
        mcpRemoteDecision({ authError: true, headless: true, allowed }),
      ).toBe("rethrow");
    }
  });

  it("refuses without the opt-in and runs with it", () => {
    expect(
      mcpRemoteDecision({ authError: true, headless: false, allowed: false }),
    ).toBe("refuse");
    expect(
      mcpRemoteDecision({ authError: true, headless: false, allowed: true }),
    ).toBe("run");
  });
});

describe("mcpRemoteArgs", () => {
  it("is npx's arguments for the server's address", () => {
    expect(mcpRemoteArgs("https://example.com/mcp")).toEqual([
      "-y",
      "mcp-remote",
      "https://example.com/mcp",
    ]);
  });

  it("names Supabase's OAuth scopes for its server", () => {
    const args = mcpRemoteArgs("https://mcp.supabase.com/mcp");
    expect(args.slice(0, 4)).toEqual([
      "-y",
      "mcp-remote",
      "https://mcp.supabase.com/mcp",
      "--static-oauth-client-metadata",
    ]);
    expect(JSON.parse(args[4]).scope.split(" ")).toEqual([
      "organizations:read",
      "projects:read",
      "database:read",
      "analytics:read",
      "secrets:read",
      "edge_functions:read",
      "environment:read",
      "storage:read",
    ]);
  });
});

describe("what the connection says", () => {
  const url = "https://example.com/mcp";

  it("off: what happened, what cn can do, and exactly how to allow it", () => {
    const text = mcpRemoteOffWarning("Datadog", url);
    expect(text).toContain("Datadog answered with an authentication error");
    expect(text).toContain("mcp-remote package if you allow it");
    expect(text).toContain(`npx -y mcp-remote ${url}`);
    expect(text).toContain(`set ${MCP_REMOTE_FALLBACK_ENV}=1`);
    expect(text).toContain("start cn again");
  });

  it("on: the command being run, and what it does not carry over", () => {
    const text = mcpRemoteRunningWarning("Datadog", url);
    expect(text).toContain(`Running \`npx -y mcp-remote ${url}\``);
    expect(text).toContain(MCP_REMOTE_FALLBACK_ENV);
    expect(text).toContain("requestOptions");
    expect(text).toContain("apiKey");
  });

  it("a refused sign-in keeps its cause and leaves its warning", () => {
    const cause = Object.assign(new Error("HTTP 401"), { code: 401 });
    const error = new McpSignInNotAllowedError("Datadog", url, cause);
    expect(error.cause).toBe(cause);
    expect(error.message).toContain("cn did not sign in");
    expect(signInWarnings(error)).toEqual([
      mcpRemoteOffWarning("Datadog", url),
    ]);
    expect(signInWarnings(cause)).toEqual([]);
    expect(signInWarnings(undefined)).toEqual([]);
  });
});
