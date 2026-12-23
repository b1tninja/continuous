import { describe, expect, it } from "vitest";

import { mcpServerConfigErrors, mcpServerNoticeError } from "./mcpConfigErrors";

describe("mcpServerConfigErrors", () => {
  it("one non-fatal error per server error, each naming the server", () => {
    const out = mcpServerConfigErrors({
      name: "Datadog",
      errors: ['Failed to connect to "Datadog"\nError: timed out', "second"],
    });
    expect(out).toEqual([
      {
        fatal: false,
        message: 'Failed to connect to "Datadog"\nError: timed out',
        action: { kind: "openMcpServers", server: "Datadog" },
      },
      {
        fatal: false,
        message: "second",
        action: { kind: "openMcpServers", server: "Datadog" },
      },
    ]);
  });

  it("keeps each message exactly as the server recorded it", () => {
    const message = "  odd spacing\n\nand lines ";
    expect(
      mcpServerConfigErrors({ name: "x", errors: [message] })[0].message,
    ).toBe(message);
  });

  it("nothing for a server with no errors", () => {
    expect(mcpServerConfigErrors({ name: "Wiz", errors: [] })).toEqual([]);
  });

  it("is never fatal: the rest of the config works without the server", () => {
    const out = mcpServerConfigErrors({ name: "a", errors: ["1", "2", "3"] });
    expect(out.every((e) => e.fatal === false)).toBe(true);
  });
});

describe("mcpServerNoticeError", () => {
  it("joins the notices after the server's name, and names the server", () => {
    expect(
      mcpServerNoticeError("Google Docs", [
        "update_doc: description cut to 1024 characters",
        "update_doc: hidden characters or comments removed",
      ]),
    ).toEqual({
      fatal: false,
      message:
        "MCP server Google Docs: update_doc: description cut to 1024 characters; update_doc: hidden characters or comments removed",
      action: { kind: "openMcpServers", server: "Google Docs" },
    });
  });
});
