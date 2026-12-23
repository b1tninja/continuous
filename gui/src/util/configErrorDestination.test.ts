import type { ConfigValidationError } from "@continuedev/config-yaml";
import { describe, expect, it } from "vitest";

import {
  configErrorDestination,
  MCP_ERROR_NAMES_SHOWN,
} from "./configErrorDestination";
import { CONFIG_ROUTES } from "./navigation";

const mcp = (server: string, message = "x"): ConfigValidationError => ({
  fatal: false,
  message,
  action: { kind: "openMcpServers", server },
});
const plain = (message: string): ConfigValidationError => ({
  fatal: false,
  message,
});

describe("configErrorDestination", () => {
  it("sends errors about one server to the MCP servers page, naming it", () => {
    const d = configErrorDestination([mcp("Datadog")]);
    expect(d.route).toBe(CONFIG_ROUTES.MCP);
    expect(d.tooltip).toBe(
      "A problem with MCP server Datadog. View MCP servers",
    );
  });

  it("names each server once, however many errors it has", () => {
    const d = configErrorDestination([
      mcp("Datadog"),
      mcp("Datadog", "again"),
      mcp("Wiz"),
    ]);
    expect(d.route).toBe(CONFIG_ROUTES.MCP);
    expect(d.tooltip).toBe(
      "A problem with MCP servers Datadog, Wiz. View MCP servers",
    );
  });

  it("lists a few servers and counts the rest", () => {
    const names = ["A", "B", "C", "D", "E"];
    const d = configErrorDestination(names.map((n) => mcp(n)));
    expect(d.tooltip).toContain(
      names.slice(0, MCP_ERROR_NAMES_SHOWN).join(", "),
    );
    expect(d.tooltip).toContain(
      ` and ${names.length - MCP_ERROR_NAMES_SHOWN} more`,
    );
    expect(d.tooltip).not.toContain("D,");
  });

  it("keeps the Configs page for an error that is not about a server", () => {
    const d = configErrorDestination([plain("bad yaml")]);
    expect(d.route).toBe(CONFIG_ROUTES.CONFIGS);
    expect(d.tooltip).toBe("View configuration errors");
  });

  it("keeps the Configs page when a config error comes with a server's", () => {
    const d = configErrorDestination([mcp("Datadog"), plain("bad yaml")]);
    expect(d.route).toBe(CONFIG_ROUTES.CONFIGS);
    expect(d.tooltip).toBe("View configuration errors");
  });

  it("keeps the Configs page, and says the missing key, when a key is missing too", () => {
    const d = configErrorDestination([mcp("Datadog")], "AK is not set");
    expect(d.route).toBe(CONFIG_ROUTES.CONFIGS);
    expect(d.tooltip).toBe("AK is not set. View configuration errors");
  });

  it("says the missing key on the Configs page for any other error", () => {
    const d = configErrorDestination([plain("x")], "AK is not set");
    expect(d.tooltip).toBe("AK is not set. View configuration errors");
  });

  it("has a safe answer for no errors at all", () => {
    for (const none of [undefined, []]) {
      const d = configErrorDestination(none);
      expect(d.route).toBe(CONFIG_ROUTES.CONFIGS);
      expect(d.tooltip).toBe("View configuration errors");
    }
  });
});
