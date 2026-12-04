import { describe, expect, it } from "vitest";
import { mcpServerSchema } from "./index.js";

const server = (oauth: unknown) => ({
  name: "github",
  type: "streamable-http",
  url: "https://api.githubcopilot.com/mcp/",
  oauth,
});

describe("mcp server oauth settings", () => {
  it("accepts a static client with a fixed callback port", () => {
    const parsed = mcpServerSchema.safeParse(
      server({
        clientId: "Iv1.abc",
        clientSecret: "from-secrets-store",
        callbackPort: 8765,
        redirectHost: "127.0.0.1",
      }),
    );
    expect(parsed.success).toBe(true);
  });

  it("keeps the existing callbackPort-only form working", () => {
    expect(
      mcpServerSchema.safeParse(server({ callbackPort: 3456 })).success,
    ).toBe(true);
  });

  it("accepts a callback path and extra authorization parameters", () => {
    const parsed = mcpServerSchema.safeParse(
      server({
        clientId: "client-123",
        callbackPort: 8765,
        callbackPath: "/oauth/callback",
        authorizeParams: {
          audience: "https://api.example.com",
          prompt: "consent",
        },
      }),
    );
    expect(parsed.success).toBe(true);
  });

  it("rejects a callback path that is not a plain path", () => {
    for (const bad of ["oauth/callback", "/cb?x=1", "/cb#frag", "/a b", ""]) {
      expect(
        mcpServerSchema.safeParse(server({ callbackPath: bad })).success,
      ).toBe(false);
    }
  });

  it("rejects authorization parameters that make up the flow itself", () => {
    for (const key of [
      "client_id",
      "redirect_uri",
      "response_type",
      "state",
      "code_challenge",
      "code_challenge_method",
      "scope",
      "resource",
      "STATE", // case does not matter
      " state ", // nor does padding
    ]) {
      const parsed = mcpServerSchema.safeParse(
        server({ authorizeParams: { [key]: "x" } }),
      );
      expect(parsed.success, key).toBe(false);
    }
  });

  it("leaves a server without the new settings valid", () => {
    expect(mcpServerSchema.safeParse(server({})).success).toBe(true);
  });

  it("rejects an empty client id and an unknown redirect host", () => {
    expect(mcpServerSchema.safeParse(server({ clientId: "" })).success).toBe(
      false,
    );
    expect(
      mcpServerSchema.safeParse(server({ redirectHost: "0.0.0.0" })).success,
    ).toBe(false);
  });
});
