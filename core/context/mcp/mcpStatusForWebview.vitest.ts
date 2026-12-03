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

  it("leaves out an API key, an OAuth client secret and request options", () => {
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
    });
    // The connection keeps what it was given
    expect((status as any).apiKey).toBe("key-value-1");
    expect((status as any).oauth.clientSecret).toBe("secret-value-2");
  });

  it("sends the names of the environment variables and headers, never their values", () => {
    const status = {
      ...lists,
      id: "remote",
      name: "remote",
      type: "streamable-http",
      url: "https://mcp.example.test/mcp",
      requestOptions: {
        headers: { Authorization: "Bearer token-value-5", "X-Team": "blue" },
      },
    } as MCPServerStatus;
    const local = {
      ...lists,
      id: "local",
      name: "local",
      type: "stdio",
      command: "node",
      args: ["server.js"],
      env: { API_KEY: "env-secret-6", MODE: "fast" },
    } as unknown as MCPServerStatus;

    const remoteOut = mcpStatusForWebview(status) as any;
    const localOut = mcpStatusForWebview(local) as any;
    expect(remoteOut.headerNames).toEqual(["Authorization", "X-Team"]);
    expect(remoteOut.requestOptions).toBeUndefined();
    expect(localOut.envNames).toEqual(["API_KEY", "MODE"]);
    expect(localOut.env).toBeUndefined();
    const sent = JSON.stringify([remoteOut, localOut]);
    for (const value of ["token-value-5", "env-secret-6", "fast", "blue"]) {
      expect(sent).not.toContain(value);
    }
    // The connection keeps its values
    expect((local as any).env.API_KEY).toBe("env-secret-6");
    expect((status as any).requestOptions.headers.Authorization).toBe(
      "Bearer token-value-5",
    );
  });

  it("hides a credential in the command line, the address and the messages", () => {
    const local = {
      ...lists,
      id: "local",
      name: "local",
      type: "stdio",
      command: "node",
      args: ["server.js", "--token", "abc123secretvalue", "--port", "8080"],
      env: { MODE: "fast" },
    } as unknown as MCPServerStatus;
    const remote = {
      ...lists,
      id: "remote",
      name: "remote",
      type: "streamable-http",
      url: "https://mcp.example.test/mcp?api_key=urlkey987654321&v=1",
      requestOptions: {
        headers: { Authorization: "Bearer headertoken-55555" },
      },
      errors: [
        'Failed to connect to "remote"\nError: 401 for https://mcp.example.test/mcp?api_key=urlkey987654321 with Bearer headertoken-55555',
      ],
      infos: ["sent headertoken-55555"],
    } as unknown as MCPServerStatus;

    const localOut = mcpStatusForWebview(local) as any;
    const remoteOut = mcpStatusForWebview(remote) as any;
    const sent = JSON.stringify([localOut, remoteOut]);
    for (const value of [
      "abc123secretvalue",
      "urlkey987654321",
      "headertoken-55555",
    ]) {
      expect(sent).not.toContain(value);
    }
    // What the card shows still reads: the rest of the line and the address
    expect(localOut.args.slice(0, 2)).toEqual(["server.js", "--token"]);
    expect(localOut.args.slice(3)).toEqual(["--port", "8080"]);
    expect(localOut.maskedArgs).toEqual([2]);
    expect(remoteOut.url).toMatch(
      /^https:\/\/mcp\.example\.test\/mcp\?api_key=/,
    );
    expect(remoteOut.url).toContain("&v=1");
    expect(remoteOut.errors[0]).toContain("Failed to connect");
    // The connection keeps what it was given
    expect((local as any).args).toContain("abc123secretvalue");
    expect((remote as any).url).toContain("urlkey987654321");
  });

  it("keeps what the server card shows for a local server", () => {
    const status = {
      ...lists,
      id: "local",
      name: "local",
      type: "stdio",
      command: "node",
      args: ["server.js"],
      cwd: "/work",
      sourceFile: "/work/.mcp.json",
      requestOptions: { caBundlePath: "/certs/ca.pem" },
      client: { secretive: true },
    } as unknown as MCPServerStatus;

    const out = mcpStatusForWebview(status) as any;
    expect(out).toMatchObject({
      command: "node",
      args: ["server.js"],
      cwd: "/work",
      sourceFile: "/work/.mcp.json",
    });
    expect(out.envNames).toBeUndefined();
    expect(out.headerNames).toBeUndefined();
    expect(out.requestOptions).toBeUndefined();
    expect(out.client).toBeUndefined();
  });
});
