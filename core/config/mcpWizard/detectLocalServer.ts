import * as fs from "node:fs";
import * as path from "node:path";

import * as YAML from "yaml";

import { parseMcpPaste } from "./parseMcpPaste";
import type { McpCandidate, McpPasteResult } from "./types";

/*
  What a project folder says about the MCP server in it, from its own files:
  a server definition it already carries, else its package manifest. Files are
  read and nothing is run or imported; whether a found command really is a
  stdio server is settled by the dialog's Test.
*/

/** Server definitions other tools keep in a project, first match per file. */
const DEFINITION_FILES = [
  ".mcp.json",
  "mcp.json",
  path.join(".vscode", "mcp.json"),
  path.join(".cursor", "mcp.json"),
];
const DEFINITION_DIRS = [
  path.join(".continuous", "mcpServers"),
  path.join(".continue", "mcpServers"),
];
const MAX_BYTES = 256 * 1024;

/** Whether `target` is the folder itself or something inside it. */
function isInside(folder: string, target: string): boolean {
  const rel = path.relative(folder, target);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/**
 * A regular file of the picked folder. A symbolic link is skipped, whatever it
 * points at: its content (a server's env values among it) would otherwise
 * reach the dialog from outside the folder. A leading byte order mark (a
 * Windows PowerShell 5.1 file has one) is dropped so that JSON.parse accepts
 * the text.
 */
function read(file: string): string | undefined {
  try {
    const stat = fs.lstatSync(file);
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size > MAX_BYTES) {
      return undefined;
    }
    const text = fs.readFileSync(file, "utf8");
    return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  } catch {
    return undefined;
  }
}

/** A real folder, not a link to one elsewhere. */
function isRealDir(dir: string): boolean {
  try {
    const stat = fs.lstatSync(dir);
    return stat.isDirectory() && !stat.isSymbolicLink();
  } catch {
    return false;
  }
}

function list(dir: string): string[] {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
}

/**
 * A command or folder written relative to the project, made absolute: the
 * server is added from another workspace, where the relative path means
 * nothing. A bare program name (`npx`, `python`) is left to PATH.
 */
function anchor(candidate: McpCandidate, folder: string): McpCandidate {
  const command = candidate.command;
  if (command === undefined) return candidate;
  const relative =
    /[\\/]/.test(command) &&
    !path.isAbsolute(command) &&
    !command.startsWith("$");
  return {
    ...candidate,
    ...(relative ? { command: path.resolve(folder, command) } : {}),
    cwd: candidate.cwd ? path.resolve(folder, candidate.cwd) : folder,
  };
}

function fromText(text: string, file: string): McpCandidate[] {
  return parseMcpPaste(text).candidates.map((c) => ({
    ...c,
    warnings: [...c.warnings, `Taken from ${file}.`],
  }));
}

function definitions(folder: string): McpCandidate[] {
  const found: McpCandidate[] = [];
  for (const name of DEFINITION_FILES) {
    const text = read(path.join(folder, name));
    if (text) found.push(...fromText(text, name));
  }
  for (const dir of DEFINITION_DIRS) {
    if (!isRealDir(path.join(folder, dir))) continue;
    for (const name of list(path.join(folder, dir))) {
      const text = read(path.join(folder, dir, name));
      if (!text) continue;
      const file = path.join(dir, name);
      if (name.endsWith(".json")) {
        found.push(...fromText(text, file));
        continue;
      }
      if (!/\.ya?ml$/.test(name)) continue;
      let servers: unknown;
      try {
        servers = (YAML.parse(text) as { mcpServers?: unknown })?.mcpServers;
      } catch {
        continue;
      }
      for (const server of Array.isArray(servers) ? servers : []) {
        found.push(...fromText(JSON.stringify(server), file));
      }
    }
  }
  return found;
}

/** The lines of one TOML table, without comments. */
function tomlTable(text: string, name: string): string[] {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => l.trim() === `[${name}]`);
  if (start < 0) return [];
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^\s*\[/.test(l));
  return (end < 0 ? rest : rest.slice(0, end)).filter(
    (l) => l.trim() && !l.trim().startsWith("#"),
  );
}

/** Whether the project depends on an MCP server library. */
function usesPythonMcp(text: string): boolean {
  return /["'](?:mcp|fastmcp)(?:\[[^\]]*\])?\s*(?:[<>=!~;@][^"']*)?["']|^\s*(?:mcp|fastmcp)\s*=/m.test(
    text,
  );
}

function candidate(
  name: string,
  command: string,
  args: string[],
  folder: string,
  warnings: string[],
): McpCandidate {
  return {
    name,
    nameGuessed: true,
    transport: "stdio",
    transportGuessed: true,
    command,
    args,
    cwd: folder,
    env: [],
    headers: [],
    sourceFormat: "command-line",
    warnings,
  };
}

function pythonServers(
  folder: string,
  platform: NodeJS.Platform,
): McpPasteResult {
  const text = read(path.join(folder, "pyproject.toml"));
  if (!text) return { candidates: [], warnings: [] };
  const scripts = tomlTable(text, "project.scripts")
    .map((l) => /^\s*["']?([\w.-]+)["']?\s*=\s*["']([\w.:]+)["']/.exec(l))
    .filter((m): m is RegExpExecArray => !!m)
    .map((m) => ({ script: m[1], target: m[2] }));
  const named = scripts.filter((s) => /mcp/i.test(`${s.script} ${s.target}`));
  if (!named.length && !usesPythonMcp(text)) {
    return { candidates: [], warnings: [] };
  }
  const chosen = named.length ? named : scripts;
  const bin = platform === "win32" ? "Scripts" : "bin";
  const exe = platform === "win32" ? ".exe" : "";
  const candidates: McpCandidate[] = [];
  const warnings: string[] = [];
  for (const { script } of chosen) {
    const installed = path.join(folder, ".venv", bin, `${script}${exe}`);
    if (fs.existsSync(installed)) {
      candidates.push(
        candidate(script, installed, [], folder, [
          `${script} is a script in pyproject.toml, installed in this project's .venv. Press Test to see whether it answers as an MCP server, and add any arguments it needs.`,
        ]),
      );
    } else if (fs.existsSync(path.join(folder, "uv.lock"))) {
      candidates.push(
        candidate(
          script,
          "uv",
          ["run", "--directory", folder, script],
          folder,
          [
            `${script} is a script in pyproject.toml that is not installed in .venv; uv installs it when it starts.`,
          ],
        ),
      );
    } else {
      warnings.push(
        `pyproject.toml has the script ${script}, but it is not installed in ${path.join(folder, ".venv")}. Install the project there (pip install -e .) and look again.`,
      );
    }
  }
  if (!scripts.length) {
    warnings.push(
      "pyproject.toml depends on an MCP library but lists no [project.scripts]. Enter the command that starts the server, such as the .venv's python with -m and the module.",
    );
  }
  return { candidates, warnings };
}

/** Whether the file, with any links followed, is still in the folder. */
function insideReal(folder: string, target: string): boolean {
  try {
    return isInside(fs.realpathSync(folder), fs.realpathSync(target));
  } catch {
    return true; // not there: reported as missing
  }
}

function nodeServers(folder: string): McpPasteResult {
  const text = read(path.join(folder, "package.json"));
  if (!text) return { candidates: [], warnings: [] };
  let manifest: Record<string, any>;
  try {
    manifest = JSON.parse(text) ?? {};
  } catch {
    return { candidates: [], warnings: ["package.json is not valid JSON."] };
  }
  const deps = { ...manifest.dependencies, ...manifest.devDependencies };
  if (!deps["@modelcontextprotocol/sdk"] && !deps.fastmcp) {
    return { candidates: [], warnings: [] };
  }
  const short = String(manifest.name ?? path.basename(folder)).replace(
    /^@[^/]+\//,
    "",
  );
  const bins: [string, unknown][] =
    typeof manifest.bin === "string"
      ? [[short, manifest.bin]]
      : Object.entries(manifest.bin ?? {});
  const entries = bins.length ? bins : [[short, manifest.main]];
  const candidates: McpCandidate[] = [];
  const warnings: string[] = [];
  for (const [name, file] of entries) {
    if (typeof file !== "string") continue;
    const script = path.resolve(folder, file);
    if (!isInside(folder, script) || !insideReal(folder, script)) {
      warnings.push(
        `package.json names ${file}, which is outside this folder. It is not offered.`,
      );
      continue;
    }
    if (!fs.existsSync(script)) {
      warnings.push(
        `package.json names ${file}, which is not there. Build the project and look again.`,
      );
      continue;
    }
    candidates.push(
      candidate(String(name), "node", [script], folder, [
        "Found in package.json. Press Test to see whether it answers as an MCP server.",
      ]),
    );
  }
  return { candidates, warnings };
}

export function detectLocalMcpServers(
  folder: string,
  platform: NodeJS.Platform = process.platform,
): McpPasteResult {
  const dir = path.resolve(folder);
  let isFolder = false;
  try {
    isFolder = path.isAbsolute(folder) && fs.statSync(dir).isDirectory();
  } catch {
    // reported below
  }
  if (!isFolder) {
    return {
      candidates: [],
      warnings: [`There is no folder at ${folder}. Give its full path.`],
    };
  }
  // The project's own definition beats a guess from its manifest
  const defined = definitions(dir).map((c) => anchor(c, dir));
  if (defined.length) return { candidates: defined, warnings: [] };
  const python = pythonServers(dir, platform);
  const node = nodeServers(dir);
  const candidates = [...python.candidates, ...node.candidates];
  const warnings = [...python.warnings, ...node.warnings];
  if (!candidates.length && !warnings.length) {
    warnings.push(
      "No MCP server found: no server definition, and neither pyproject.toml nor package.json uses an MCP library.",
    );
  }
  return { candidates, warnings };
}
