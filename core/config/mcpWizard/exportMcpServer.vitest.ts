import { describe, expect, it } from "vitest";

import { exportMcpServerJson } from "./exportMcpServer";
import { parseMcpPaste } from "./parseMcpPaste";

const TOKEN = "ghp_1234567890abcdefghijklmnopqrstuvwxyz";

describe("exportMcpServerJson", () => {
  it("keeps secret references and plain values as they are", () => {
    const { json, replaced } = exportMcpServerJson({
      name: "github",
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-github@1.0.0"],
      env: {
        GITHUB_TOKEN: "${{ secrets.GITHUB_TOKEN }}",
        LOG_LEVEL: "debug",
      },
    });
    expect(replaced).toEqual([]);
    expect(JSON.parse(json)).toEqual({
      mcpServers: {
        github: {
          command: "npx",
          args: ["-y", "@modelcontextprotocol/server-github@1.0.0"],
          env: {
            GITHUB_TOKEN: "${{ secrets.GITHUB_TOKEN }}",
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
      "${{ secrets.MY_GH_GITHUB_TOKEN }}",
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
        Authorization: "Bearer ${{ secrets.DOCS_AUTHORIZATION }}",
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
  });
});
