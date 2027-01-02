import { afterEach, describe, expect, it } from "vitest";

import { setMaskSecretsSource } from "../../tools/permissions/maskSecrets";

import { exportMcpServerJson } from "./exportMcpServer";
import { parseMcpPaste } from "./parseMcpPaste";

const TOKEN = "ghp_1234567890abcdefghijklmnopqrstuvwxyz";

describe("exportMcpServerJson", () => {
  it("writes secret references as variables and keeps plain values", () => {
    const { json, replaced, variables } = exportMcpServerJson({
      name: "github",
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-github@1.0.0"],
      env: {
        GITHUB_TOKEN: "${{ secrets.GITHUB_TOKEN }}",
        LOG_LEVEL: "debug",
      },
    });
    expect(replaced).toEqual([]);
    expect(variables).toEqual(["GITHUB_TOKEN"]);
    expect(JSON.parse(json)).toEqual({
      mcpServers: {
        github: {
          type: "stdio",
          command: "npx",
          args: ["-y", "@modelcontextprotocol/server-github@1.0.0"],
          env: {
            GITHUB_TOKEN: "${GITHUB_TOKEN}",
            LOG_LEVEL: "debug",
          },
        },
      },
    });
  });

  it("never lets a literal credential reach the text", () => {
    const { json, replaced } = exportMcpServerJson({
      name: "my-gh",
      command: "npx",
      args: ["server", `--token=${TOKEN}`],
      env: { GITHUB_TOKEN: TOKEN },
    });
    expect(json).not.toContain(TOKEN);
    expect(replaced).toEqual(["MY_GH_ARG_2", "MY_GH_GITHUB_TOKEN"]);
    expect(JSON.parse(json).mcpServers["my-gh"].env.GITHUB_TOKEN).toBe(
      "${MY_GH_GITHUB_TOKEN}",
    );
  });

  it("writes a remote server with headers, keeping the scheme of a credential", () => {
    const { json, replaced } = exportMcpServerJson({
      name: "docs",
      url: "https://mcp.example.com/mcp",
      requestOptions: {
        headers: { Authorization: `Bearer ${TOKEN}`, "X-Team": "core" },
      },
    });
    expect(json).not.toContain(TOKEN);
    expect(replaced).toEqual(["DOCS_AUTHORIZATION"]);
    expect(JSON.parse(json).mcpServers.docs).toEqual({
      url: "https://mcp.example.com/mcp",
      type: "http",
      headers: {
        Authorization: "Bearer ${DOCS_AUTHORIZATION}",
        "X-Team": "core",
      },
    });
  });

  it("turns apiKey into an Authorization header reference", () => {
    const { json, replaced } = exportMcpServerJson({
      name: "svc",
      type: "sse",
      url: "https://svc.example.com/sse",
      apiKey: "plain-literal-key",
    });
    expect(json).not.toContain("plain-literal-key");
    expect(replaced).toEqual(["SVC_API_KEY"]);
    expect(JSON.parse(json).mcpServers.svc.type).toBe("sse");
  });

  it("round-trips through the paste parser", () => {
    const { json } = exportMcpServerJson({
      name: "mem",
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-memory@1.0.0"],
    });
    const parsed = parseMcpPaste(json);
    expect(parsed.candidates).toHaveLength(1);
    expect(parsed.candidates[0].name).toBe("mem");
    expect(parsed.candidates[0].command).toBe("npx");
    expect(parsed.candidates[0].warnings).toEqual([]);
  });
});

describe("exportMcpServerJson: credentials in other places", () => {
  const LITERAL = "Zq8vT2mK9pL4";
  const exported = (entry: Record<string, unknown>) => {
    const r = exportMcpServerJson({ name: "s", ...entry });
    return { ...r, server: JSON.parse(r.json).mcpServers.s };
  };

  afterEach(() => setMaskSecretsSource(() => true));

  it("replaces a key in the query and a password in the address", () => {
    const { json, server, replaced } = exported({
      url: `https://me:${LITERAL}@mcp.example.com/mcp?api_key=${LITERAL}&team=core`,
    });
    expect(json).not.toContain(LITERAL);
    expect(server.url).toBe(
      "https://me:${S_PASSWORD}@mcp.example.com/mcp?api_key=${S_API_KEY}&team=core",
    );
    expect(replaced).toEqual(["S_PASSWORD", "S_API_KEY"]);
    expect(parseMcpPaste(json).candidates[0].url).toBe(server.url);
  });

  it("replaces a token used as the user name or in the path", () => {
    expect(
      exported({ url: `https://${LITERAL}@h.example.com/mcp` }).server.url,
    ).toBe("https://${S_TOKEN}@h.example.com/mcp");
    expect(
      exported({ url: `https://h.example.com/${TOKEN}/mcp` }).server.url,
    ).toBe("https://h.example.com/${S_URL}/mcp");
  });

  it("replaces the value after a credential flag and keeps the flag", () => {
    const { json, server } = exported({
      command: "node",
      args: [
        "--token",
        LITERAL,
        `--api-key=${LITERAL}`,
        "--header",
        `Authorization: Bearer ${LITERAL}`,
        `postgresql://me:${LITERAL}@db.example.com/app`,
      ],
    });
    expect(json).not.toContain(LITERAL);
    expect(server.args).toEqual([
      "--token",
      "${S_ARG_2}",
      "--api-key=${S_ARG_3}",
      "--header",
      "Authorization: Bearer ${S_ARG_5}",
      "postgresql://me:${S_PASSWORD}@db.example.com/app",
    ]);
  });

  it("replaces a credential in the command itself", () => {
    const { server } = exported({ command: `API_KEY=${LITERAL} node s.js` });
    expect(server.command).toBe("API_KEY=${S_API_KEY} node s.js");
  });

  it("keeps references inside arguments and addresses", () => {
    const args = ["--token", "${{ secrets.A }}", "--api-key=${{ secrets.B }}"];
    expect(exported({ command: "node", args })).toMatchObject({
      replaced: [],
      server: { args: ["--token", "${A}", "--api-key=${B}"] },
    });
    const url =
      "https://me:${{ secrets.A }}@h.example.com/mcp?key=${{ secrets.B }}";
    expect(exported({ url })).toMatchObject({
      replaced: [],
      server: { url: "https://me:${A}@h.example.com/mcp?key=${B}" },
    });
  });

  it("does not let a literal through beside a reference", () => {
    const { json } = exported({
      command: "node",
      env: { PAIR: `\${{ secrets.A }}:${TOKEN}` },
    });
    expect(json).not.toContain(TOKEN);
  });

  it("leaves ordinary arguments and values alone", () => {
    const entry = {
      command: "docker",
      args: [
        "run",
        "-i",
        "--rm",
        "-e",
        "GITHUB_TOKEN",
        "-v",
        "/a:/b",
        "--port=3000",
        "ghcr.io/github/github-mcp-server:v2.1.0",
      ],
      cwd: "/home/me/project",
      env: { LOG_LEVEL: "debug", PORT: "3000" },
    };
    expect(exported(entry)).toMatchObject({ replaced: [], server: entry });
  });

  it("still replaces credentials while display masking is off", () => {
    setMaskSecretsSource(() => false);
    const { json } = exported({
      command: "node",
      args: ["--password", "hunter2", "--api-key=letmein"],
      env: { DB_PASSWORD: "opensesame" },
    });
    for (const v of ["hunter2", "letmein", "opensesame"]) {
      expect(json).not.toContain(v);
    }
  });

  it("makes valid reference names that no existing reference has", () => {
    const { replaced } = exportMcpServerJson({
      name: "1password",
      url: "https://h.example.com/mcp",
      apiKey: LITERAL,
      requestOptions: {
        headers: { "X-Other": "${{ secrets.MCP_1PASSWORD_API_KEY }}" },
      },
    });
    expect(replaced).toEqual(["MCP_1PASSWORD_API_KEY_2"]);
  });

  it("names the settings it leaves out", () => {
    const { json, omitted } = exported({
      url: "https://h.example.com/mcp",
      oauth: { clientId: "abc", clientSecret: LITERAL },
      requestOptions: { proxy: "http://proxy:3128" },
    });
    expect(omitted).toEqual(["oauth", "requestOptions.proxy"]);
    expect(json).not.toContain(LITERAL);
  });

  it("replaces credentials in JSON, behind other flags and in newer key formats", () => {
    const firecrawl = "fc-" + "3f9a1c7e5b2d8046a1e3c5f7092b4d6e";
    const opaque = "Zq8vT2mK9pL4xW7nR3sY6uB1cD5eF0gH";
    const { json, server } = exported({
      command: "node",
      args: ["--pwd", LITERAL, "--credentials", LITERAL],
      env: {
        OPENAPI_MCP_HEADERS: `{"Authorization": "Bearer ${LITERAL}", "Notion-Version": "2025-09-03"}`,
        CUSTOM: opaque,
        OTHER: firecrawl,
        PORT: 3000,
      },
    });
    for (const v of [LITERAL, firecrawl, opaque]) expect(json).not.toContain(v);
    expect(server.env.OPENAPI_MCP_HEADERS).toBe(
      '{"Authorization": "Bearer ${S_OPENAPI_MCP_HEADERS}", "Notion-Version": "2025-09-03"}',
    );
    expect(server.env.PORT).toBe("3000");
    expect(server.args).toEqual([
      "--pwd",
      "${S_ARG_2}",
      "--credentials",
      "${S_ARG_4}",
    ]);
    expect(
      exported({ url: `https://h.example.com/s/${opaque}/mcp` }).server.url,
    ).toBe("https://h.example.com/s/${S_URL}/mcp");
    expect(
      exported({ url: `https://h.example.com/mcp?t=${opaque}` }).server.url,
    ).toBe("https://h.example.com/mcp?t=${S_T}");
  });

  it("gives the server a name other clients accept", () => {
    const { json } = exportMcpServerJson({
      name: "My docs (prod)",
      url: "https://h.example.com/mcp",
    });
    expect(Object.keys(JSON.parse(json).mcpServers)).toEqual(["My-docs-prod"]);
  });
});
