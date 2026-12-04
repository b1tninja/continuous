import { describe, expect, it } from "vitest";

import { AdapterEnv, ImportAdapter, scanTool, ToolScan } from "./adapter";
import {
  claudeCodeAdapter,
  clineAdapter,
  cursorAdapter,
  openCodeAdapter,
  stripJsonc,
} from "./adapters";
import { convertNeutral } from "./convert";
import { translateVariables } from "./variables";

const CANARY = "sk-CANARY-do-not-leak-0123456789";

const env: AdapterEnv = {
  platform: "linux",
  home: "/home/u",
  cwd: "/work/app",
};

function scan(adapter: ImportAdapter, files: Record<string, string>): ToolScan {
  return scanTool(adapter, env, {
    exists: (p) => p in files,
    read: (p) => files[p],
  });
}

function found(s: ToolScan) {
  if (s.status !== "found") throw new Error("expected found");
  return s;
}

describe("scanTool", () => {
  it("says not-found, not an error, when no file exists", () => {
    const s = scan(claudeCodeAdapter, {});
    expect(s).toEqual({
      status: "not-found",
      tool: "claude-code",
      label: "Claude Code",
    });
  });

  it("carries a readOn date on every adapter", () => {
    for (const a of [
      claudeCodeAdapter,
      cursorAdapter,
      openCodeAdapter,
      clineAdapter,
    ]) {
      expect(a.readOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });
});

describe("Claude Code adapter", () => {
  const claudeJson = JSON.stringify({
    oauthAccount: { emailAddress: CANARY },
    history: [{ display: CANARY }],
    mcpServers: {
      shared: { type: "stdio", command: "user-cmd" },
      gh: {
        type: "http",
        url: "https://api.example.com/mcp",
        headers: { Authorization: "Bearer ${GH_TOKEN}" },
        oauth: { clientId: "abc" },
      },
    },
    projects: {
      "/work/app": {
        allowedTools: [CANARY],
        mcpServers: { shared: { type: "stdio", command: "local-cmd" } },
      },
      "/other": { mcpServers: { other: { command: "x" } } },
    },
  });
  const mcpJson = JSON.stringify({
    mcpServers: {
      shared: { command: "project-cmd" },
      db: {
        command: "npx",
        args: ["-y", "db-mcp"],
        env: { DB_URL: "${DB_URL:-postgres://localhost/x}", PLAIN: "1" },
      },
    },
  });
  const files = {
    "/home/u/.claude.json": claudeJson,
    "/work/app/.mcp.json": mcpJson,
  };

  it("takes local over project over user, whole entry, and names the shadowed", () => {
    const s = found(scan(claudeCodeAdapter, files));
    const shared = s.servers.find((x) => x.name === "shared");
    expect(shared?.scope).toBe("local");
    expect(shared?.entry.command).toBe("local-cmd");
    expect(s.shadowed).toEqual(
      expect.arrayContaining([
        { name: "shared", scope: "project", by: "local" },
        { name: "shared", scope: "user", by: "local" },
      ]),
    );
    expect(s.servers.map((x) => x.name).sort()).toEqual(["db", "gh", "shared"]);
  });

  it("reads only mcpServers: nothing else of ~/.claude.json reaches the result", () => {
    const s = found(scan(claudeCodeAdapter, files));
    const conv = convertNeutral(s.servers, []);
    expect(
      JSON.stringify([s.servers, conv.servers, conv.skipped]),
    ).not.toContain(CANARY);
    const bad = found(
      scan(claudeCodeAdapter, { "/home/u/.claude.json": `{ ${CANARY}` }),
    );
    expect(bad.errors[0].message).toBe("The file is not valid JSON");
    expect(JSON.stringify(bad)).not.toContain(CANARY);
  });

  it("turns variables into secret references and drops oauth with a note", () => {
    const s = found(scan(claudeCodeAdapter, files));
    const conv = convertNeutral(s.servers, []);
    const gh = conv.servers.find((x) => x.name === "gh")!;
    expect(gh.yaml.requestOptions).toEqual({
      headers: { Authorization: "Bearer ${{ secrets.GH_TOKEN }}" },
    });
    expect(gh.references).toEqual(["GH_TOKEN"]);
    expect(gh.notes.join(" ")).toContain("oauth");
    const db = conv.servers.find((x) => x.name === "db")!;
    expect((db.yaml.env as any).DB_URL).toBe("${{ secrets.DB_URL }}");
    expect(db.notes.join(" ")).toContain("default for DB_URL");
  });

  it("skips a name already in config.yaml", () => {
    const s = found(scan(claudeCodeAdapter, files));
    const conv = convertNeutral(s.servers, ["DB"]);
    expect(conv.skipped).toEqual([{ name: "db", reason: "duplicate" }]);
  });

  it("matches the project folder with Windows spelling", () => {
    const winEnv: AdapterEnv = {
      platform: "win32",
      home: "C:\\Users\\u",
      cwd: "C:\\Work\\App",
    };
    const text = JSON.stringify({
      projects: { "c:/work/app": { mcpServers: { w: { command: "w" } } } },
    });
    const s = scanTool(claudeCodeAdapter, winEnv, {
      exists: (p) => p === "C:\\Users\\u\\.claude.json",
      read: () => text,
    });
    expect(found(s).servers.map((x) => x.name)).toEqual(["w"]);
  });
});

describe("Cursor adapter", () => {
  const user = JSON.stringify({
    mcpServers: {
      local: {
        command: "node",
        args: ["${workspaceFolder}/srv.js"],
        env: { API_KEY: "${env:CURSOR_KEY}", TOKEN: CANARY },
        envFile: ".env",
      },
      remote: {
        url: "https://x.example/mcp",
        auth: { CLIENT_ID: "id", CLIENT_SECRET: CANARY },
      },
    },
  });

  it("needs attention for workspaceFolder in a user file, resolves it in a project file", () => {
    const u = found(scan(cursorAdapter, { "/home/u/.cursor/mcp.json": user }));
    const conv = convertNeutral(u.servers, []);
    expect(conv.servers.map((x) => x.name)).toEqual(["remote"]);
    expect(conv.skipped[0].name).toBe("local");
    expect(conv.skipped[0].detail).toContain("workspaceFolder");

    const p = found(
      scan(cursorAdapter, { "/work/app/.cursor/mcp.json": user }),
    );
    const pc = convertNeutral(p.servers, []);
    const local = pc.servers.find((x) => x.name === "local")!;
    expect(local.yaml.args).toEqual(["/work/app/srv.js"]);
    expect((local.yaml.env as any).API_KEY).toBe("${{ secrets.CURSOR_KEY }}");
    expect((local.yaml.env as any).TOKEN).toBe("${{ secrets.LOCAL_TOKEN }}");
    expect(local.secrets).toEqual([{ name: "LOCAL_TOKEN", value: CANARY }]);
    expect(local.notes.join(" ")).toContain("env file");
  });

  it("drops auth and keeps its secret out of the converted server", () => {
    const u = found(scan(cursorAdapter, { "/home/u/.cursor/mcp.json": user }));
    const remote = convertNeutral(u.servers, []).servers[0];
    expect(JSON.stringify(remote)).not.toContain(CANARY);
    expect(remote.notes.join(" ")).toContain("auth");
  });
});

describe("OpenCode adapter", () => {
  const jsonc = `{
    // comment with a "quote
    "mcp": {
      "fs": {
        "type": "local",
        "command": ["npx", "-y", "fs-mcp", "/tmp"],
        "environment": { "KEY": "{env:FS_KEY}" },
        "timeout": 5000, /* block */
      },
      "off": { "type": "local", "command": ["x"], "enabled": false },
      "rem": { "type": "remote", "url": "https://r.example/mcp",
               "headers": { "X-Note": "{file:./note.txt}" } },
    }
  }`;

  it("reads JSONC, splits the command array, converts ms to seconds", () => {
    const s = found(
      scan(openCodeAdapter, {
        "/home/u/.config/opencode/opencode.jsonc": jsonc,
      }),
    );
    const conv = convertNeutral(s.servers, []);
    const fs = conv.servers.find((x) => x.name === "fs")!;
    expect(fs.yaml.command).toBe("npx");
    expect(fs.yaml.args).toEqual(["-y", "fs-mcp", "/tmp"]);
    expect((fs.yaml.env as any).KEY).toBe("${{ secrets.FS_KEY }}");
    expect(fs.yaml.connectionTimeout).toBe(5000);
    expect(conv.skipped.find((x) => x.name === "off")?.reason).toBe("disabled");
  });

  it("lists a {file:} value as needing attention instead of importing it", () => {
    const s = found(
      scan(openCodeAdapter, {
        "/home/u/.config/opencode/opencode.jsonc": jsonc,
      }),
    );
    const conv = convertNeutral(s.servers, []);
    const rem = conv.skipped.find((x) => x.name === "rem");
    expect(rem?.detail).toContain("{file:");
  });

  it("stripJsonc leaves comment-like text inside strings", () => {
    expect(
      JSON.parse(stripJsonc('{"u": "http://a//b", /* x */ "v": [1,],}')),
    ).toEqual({
      u: "http://a//b",
      v: [1],
    });
  });
});

describe("Cline adapter", () => {
  it("keeps values as written and reports a bad file with a fixed sentence", () => {
    const f =
      "/home/u/.config/Code/User/globalStorage/saoudrizwan.claude-dev/settings/cline_mcp_settings.json";
    const ok = found(
      scan(clineAdapter, {
        [f]: JSON.stringify({ mcpServers: { a: { command: "${HOME}/x" } } }),
      }),
    );
    expect(ok.servers[0].entry.command).toBe("${HOME}/x");
    const bad = found(scan(clineAdapter, { [f]: "nope" }));
    expect(bad.errors[0].message).toBe("The file is not valid JSON");
  });
});

describe("translateVariables", () => {
  const ctx = { home: "/h", separator: "/" };
  it("leaves our own references alone", () => {
    const t = translateVariables("${{ secrets.A }}", "claude", ctx);
    expect(t.value).toBe("${{ secrets.A }}");
    expect(t.references).toEqual([]);
  });
  it("reports an unknown Cursor variable", () => {
    const t = translateVariables("${fileDirname}", "cursor", ctx);
    expect(t.attention).toHaveLength(1);
  });
});
