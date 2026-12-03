import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { detectLocalMcpServers } from "./detectLocalServer";

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-detect-"));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function put(file: string, text = "") {
  const full = path.join(dir, file);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, text);
}

const PYPROJECT = `[project]
name = "jason"
dependencies = [
  "mcp>=1.0",
]

[project.scripts]
jason = "jason.cli:main"
jason-mcp = "jason.mcp.server:main"

[tool.x]
`;

describe("detectLocalMcpServers", () => {
  it("takes the project's own definition first, with its paths made absolute", () => {
    put("pyproject.toml", PYPROJECT);
    put(
      ".mcp.json",
      JSON.stringify({
        mcpServers: { jason: { command: ".venv/Scripts/jason-mcp.exe" } },
      }),
    );
    const { candidates } = detectLocalMcpServers(dir, "win32");
    expect(candidates).toHaveLength(1);
    expect(candidates[0].command).toBe(
      path.resolve(dir, ".venv/Scripts/jason-mcp.exe"),
    );
    expect(candidates[0].cwd).toBe(dir);
  });

  it("reads a definition written in Continuous's YAML", () => {
    put(
      ".continuous/mcpServers/a.yaml",
      "mcpServers:\n  - name: a\n    command: npx\n    args: [some-server]\n",
    );
    const [found] = detectLocalMcpServers(dir).candidates;
    expect(found).toMatchObject({ name: "a", command: "npx" });
  });

  it("finds the installed MCP script of a Python project, not its other scripts", () => {
    put("pyproject.toml", PYPROJECT);
    put(".venv/Scripts/jason-mcp.exe");
    const { candidates } = detectLocalMcpServers(dir, "win32");
    expect(candidates.map((c) => c.name)).toEqual(["jason-mcp"]);
    expect(candidates[0]).toMatchObject({
      command: path.join(dir, ".venv", "Scripts", "jason-mcp.exe"),
      cwd: dir,
    });
  });

  it("says what to do when the script is not installed", () => {
    put("pyproject.toml", PYPROJECT);
    const found = detectLocalMcpServers(dir, "linux");
    expect(found.candidates).toEqual([]);
    expect(found.warnings.join(" ")).toContain("not installed");
  });

  it("finds a Node server by its bin", () => {
    put(
      "package.json",
      JSON.stringify({
        name: "@me/tool",
        bin: "build/index.js",
        dependencies: { "@modelcontextprotocol/sdk": "1" },
      }),
    );
    put("build/index.js");
    const [found] = detectLocalMcpServers(dir).candidates;
    expect(found).toMatchObject({
      name: "tool",
      command: "node",
      args: [path.join(dir, "build", "index.js")],
    });
  });

  it("leaves a project with no MCP library alone", () => {
    put("pyproject.toml", '[project]\nname = "x"\ndependencies = ["rich"]\n');
    const found = detectLocalMcpServers(dir);
    expect(found.candidates).toEqual([]);
    expect(found.warnings[0]).toContain("No MCP server found");
  });

  it("refuses a relative or missing folder", () => {
    expect(detectLocalMcpServers("nope").candidates).toEqual([]);
    expect(detectLocalMcpServers("nope").warnings[0]).toContain("full path");
  });
});
