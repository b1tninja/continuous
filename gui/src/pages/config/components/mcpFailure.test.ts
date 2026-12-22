import { describe, expect, it } from "vitest";
import { describeMcpFailure } from "./mcpFailure";

const connect = (name: string, reason: string) =>
  `Failed to connect to "${name}"\nError: ${reason}`;

describe("describeMcpFailure", () => {
  it("names a program that is not installed", () => {
    const f = describeMcpFailure([
      connect(
        "pg",
        'command "uvx" not found. To use this MCP server, install the uvx CLI.',
      ),
    ]);
    expect(f?.cause).toBe("program-missing");
    expect(f?.sentence).toBe(
      'Could not start: "uvx" was not found. Install uv, then Reload.',
    );
  });

  it("says how long it waited, or the default when the entry sets none", () => {
    const raw = [connect("a", "Connection timed out")];
    expect(describeMcpFailure(raw, [], 45)?.sentence).toMatch(
      /^No answer after 45 s\./,
    );
    expect(describeMcpFailure(raw)?.sentence).toMatch(/20 s unless/);
    expect(describeMcpFailure(raw)?.cause).toBe("timeout");
  });

  it("says the editor was the slow part when a step before the server was stuck", () => {
    const f = describeMcpFailure([
      connect(
        "a",
        "Connection timed out while waiting for the editor to answer getIdeInfo",
      ),
    ]);
    expect(f?.cause).toBe("timeout");
    expect(f?.sentence).toContain("The server was not the slow part");
    expect(f?.sentence).toContain("the editor to answer getIdeInfo");
    expect(f?.sentence).not.toContain("npx");
  });

  it("says the window was busy when core says it was held up, not that the server is slow", () => {
    const f = describeMcpFailure([
      connect(
        "a",
        "Connection timed out while waiting for the server to answer the MCP handshake (initialize)\n\nThis window was held up for 25 s while this ran, so the server may be fine. Reload the window if it keeps happening.",
      ),
    ]);
    expect(f?.cause).toBe("timeout");
    expect(f?.sentence).toContain("This window was busy for 25 s");
    expect(f?.sentence).toContain("the server may be fine");
    expect(f?.sentence).not.toContain("npx");
  });

  it("keeps the npx hint when the server itself did not answer", () => {
    for (const step of [
      "the server to answer the MCP handshake (initialize)",
      "the server's list of tools",
    ]) {
      const f = describeMcpFailure([
        connect("a", `Connection timed out while waiting for ${step}`),
      ]);
      expect(f?.sentence, step).toContain("first run of an npx server");
    }
  });

  it("says a server stopped right after it started", () => {
    const f = describeMcpFailure([
      `${connect("a", "Connection closed")}\n\nProcess output:\nSTDERR:\nboom`,
    ]);
    expect(f?.cause).toBe("exited");
  });

  it("asks for sign-in when core wrote sign-in guidance", () => {
    const f = describeMcpFailure(
      [connect("a", "HTTP 401")],
      ["a requires sign-in. Use Sign in to authenticate. (OAuth callback: x)"],
    );
    expect(f?.cause).toBe("needs-sign-in");
  });

  it("says the key was refused when a 401 has no sign-in", () => {
    const f = describeMcpFailure([connect("a", "HTTP 401 Unauthorized")]);
    expect(f?.cause).toBe("refused-key");
  });

  it("names an unresolved secret", () => {
    const f = describeMcpFailure([
      "gh MCP Server has unresolved secrets: GITHUB_TOKEN.\nSet each one in ~/.continuous/.env",
    ]);
    expect(f?.sentence).toBe(
      "The secret GITHUB_TOKEN has no value here. Enter it.",
    );
  });

  it("says a certificate is not trusted", () => {
    const f = describeMcpFailure([
      connect("a", "self-signed certificate in certificate chain"),
    ]);
    expect(f?.cause).toBe("certificate");
  });

  it("names the callback port when it is in use", () => {
    const f = describeMcpFailure([
      "The OAuth callback port 3000 is already in use. Close the program using it.",
    ]);
    expect(f?.sentence).toMatch(/^Sign-in needs port 3000/);
  });

  it("says both transports failed", () => {
    const f = describeMcpFailure([
      connect(
        "a",
        "MCP config with URL and no type specified failed both SSE and HTTP connection: x",
      ),
    ]);
    expect(f?.cause).toBe("both-transports");
  });

  it("returns nothing for a failure it does not know", () => {
    expect(describeMcpFailure([connect("a", "weird")])).toBeUndefined();
  });
});
