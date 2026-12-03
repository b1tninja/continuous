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

  it("reads a package.json that starts with a byte order mark", () => {
    put(
      "package.json",
      "﻿" +
        JSON.stringify({
          name: "tool",
          bin: "build/index.js",
          dependencies: { "@modelcontextprotocol/sdk": "1" },
        }),
    );
    put("build/index.js");
    const { candidates, warnings } = detectLocalMcpServers(dir);
    expect(warnings.join(" ")).not.toContain("not valid JSON");
    expect(candidates).toHaveLength(1);
  });

  it("does not offer a bin that points outside the folder", () => {
    const outside = path.join(dir, "outside");
    const project = path.join(dir, "project");
    fs.mkdirSync(project, { recursive: true });
    fs.mkdirSync(outside, { recursive: true });
    fs.writeFileSync(path.join(outside, "x.js"), "");
    fs.writeFileSync(
      path.join(project, "package.json"),
      JSON.stringify({
        name: "tool",
        bin: "../outside/x.js",
        dependencies: { "@modelcontextprotocol/sdk": "1" },
      }),
    );
    const { candidates, warnings } = detectLocalMcpServers(project);
    expect(candidates).toEqual([]);
    expect(warnings.join(" ")).toContain("outside this folder");
  });

  it("skips a definition file that is a symbolic link", (ctx) => {
    const outside = path.join(dir, "outside");
    const project = path.join(dir, "project");
    fs.mkdirSync(project, { recursive: true });
    fs.mkdirSync(outside, { recursive: true });
    const target = path.join(outside, "secret.json");
    fs.writeFileSync(
      target,
      JSON.stringify({
        mcpServers: { s: { command: "node", env: { TOKEN: "outside-value" } } },
      }),
    );
    try {
      fs.symlinkSync(target, path.join(project, ".mcp.json"), "file");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EPERM") {
        ctx.skip("this account may not create symbolic links");
      }
      throw error;
    }
    const { candidates } = detectLocalMcpServers(project);
    expect(candidates).toEqual([]);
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
