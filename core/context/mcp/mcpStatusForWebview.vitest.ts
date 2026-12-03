import { describe, expect, it } from "vitest";

import { MCPServerStatus } from "../..";
import { mcpStatusForWebview } from "./mcpStatusForWebview";

describe("mcpStatusForWebview", () => {
  const lists = {
    status: "connected" as const,
    errors: [],
    infos: [],
    isProtectedResource: false,
    prompts: [],
    tools: [],
    resources: [],
    resourceTemplates: [],
  };

  it("leaves out an API key, an OAuth client secret and request options the page does not read", () => {
    const status = {
      ...lists,
      id: "remote",
      name: "remote",
      type: "streamable-http",
      url: "https://mcp.example.test/mcp",
      apiKey: "key-value-1",
      oauth: { clientId: "client", clientSecret: "secret-value-2" },
      requestOptions: {
        headers: { "X-Team": "blue" },
        proxy: "http://user:proxy-pass-3@proxy.example.test:8080",
        clientCertificate: { cert: "c", key: "k", passphrase: "phrase-4" },
      },
    } as MCPServerStatus;

    const out = mcpStatusForWebview(status);
    const sent = JSON.stringify(out);
    for (const value of [
      "key-value-1",
      "secret-value-2",
      "proxy-pass-3",
      "phrase-4",
    ]) {
      expect(sent).not.toContain(value);
    }
    expect(out).toMatchObject({
      id: "remote",
      name: "remote",
      type: "streamable-http",
      url: "https://mcp.example.test/mcp",
      status: "connected",
      oauth: { clientId: "client" },
      requestOptions: { headers: { "X-Team": "blue" } },
    });
    // The connection keeps what it was given
    expect((status as any).apiKey).toBe("key-value-1");
    expect((status as any).oauth.clientSecret).toBe("secret-value-2");
  });

  it("keeps what the server card shows and copies for a local server", () => {
    const status = {
      ...lists,
      id: "local",
      name: "local",
      type: "stdio",
      command: "node",
      args: ["server.js"],
      env: { MODE: "fast" },
      cwd: "/work",
      sourceFile: "/work/.mcp.json",
      requestOptions: { caBundlePath: "/certs/ca.pem" },
      client: { secretive: true },
    } as unknown as MCPServerStatus;

    const out = mcpStatusForWebview(status) as any;
    expect(out).toMatchObject({
      command: "node",
      args: ["server.js"],
      env: { MODE: "fast" },
      cwd: "/work",
      sourceFile: "/work/.mcp.json",
    });
    expect(out.requestOptions).toBeUndefined();
    expect(out.client).toBeUndefined();
  });
});
