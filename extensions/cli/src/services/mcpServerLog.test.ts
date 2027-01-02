import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import type { AssistantUnrolled as AssistantConfig } from "@continuedev/config-yaml";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { handleSlashCommands } from "../slashCommands.js";
import {
  MCP_LOG_TAIL_CHARS,
  MCP_LOG_TAIL_LINES,
  mcpLogTail,
  mcpLogText,
} from "../ui/mcpSlashCommand.js";

import { serverLogOf, startServerLog } from "./mcpServerLog.js";
import { MCPService } from "./MCPService.js";

import { services } from "./index.js";

/*
  `/mcp log <server>` (FU12): the masked end of what a running local server
  wrote to stderr. The server is a real child process started with this node.
*/

const SECRET = "plain-looking-secret-value-78";

/** Writes `<LINES>` numbered lines, then one with its secret, and answers the handshake. */
const SERVER = `
const fs = require("node:fs");
const readline = require("node:readline");
const dir = process.argv[2];
const pids = dir + "/pids";
const run = fs.existsSync(pids) ? fs.readFileSync(pids, "utf8").trim().split("\\n").length + 1 : 1;
fs.appendFileSync(pids, process.pid + "\\n");
setTimeout(() => process.exit(0), 60000).unref();
for (let i = 0; i < Number(process.env.LINES_TO_WRITE || 0); i++) {
  process.stderr.write("run " + run + " line " + i + "\\n");
}
process.stderr.write("\\u001b[31mready\\u001b[0m with " + process.env.SERVER_API_KEY + "\\n");
if (process.env.FAIL) process.exitCode = 1;
else readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const msg = JSON.parse(line);
  if (msg.id === undefined) return;
  const result = msg.method === "initialize"
    ? { protocolVersion: msg.params.protocolVersion, capabilities: {}, serverInfo: { name: "t", version: "1" } }
    : {};
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result }) + "\\n");
});
`;

let dir: string;
let service: MCPService;
const original = services.mcp;

const pids = () => {
  const file = path.join(dir, "pids");
  return fs.existsSync(file)
    ? fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map(Number)
    : [];
};

function isRunning(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function start(name: string, env: Record<string, string> = {}) {
  const script = path.join(dir, "server.cjs");
  fs.writeFileSync(script, SERVER);
  service = new MCPService();
  (service as any).refreshPins = async () => {};
  (services as any).mcp = service;
  await service.initialize(
    {
      name: "Test",
      version: "1.0.0",
      mcpServers: [
        {
          name,
          command: process.execPath,
          args: [script, dir],
          env: { SERVER_API_KEY: SECRET, ...env },
        },
      ],
    } as unknown as AssistantConfig,
    true,
    false,
  );
}

const run = async (command: string) =>
  (await handleSlashCommands(command, {} as never))?.output ?? "";

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "cn-mcp-log-"));
});

afterEach(async () => {
  (services as any).mcp = original;
  await service?.shutdownConnections();
  for (const pid of pids()) {
    if (isRunning(pid)) process.kill(pid, "SIGKILL");
  }
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

describe("/mcp log", () => {
  it("prints the masked end of a running server's output", async () => {
    await start("My Server", { LINES_TO_WRITE: "100" });
    expect(service.getState().connections[0].status).toBe("connected");
    await vi.waitFor(() =>
      expect(service.getServerLog("My Server")?.text).toContain("ready"),
    );

    const out = await run("/mcp log My Server");
    const [head, ...lines] = out.split("\n");
    expect(head).toBe(
      `My Server: the end of its output (${MCP_LOG_TAIL_LINES} lines; /mcp log My Server 101 shows more)`,
    );
    expect(lines).toHaveLength(MCP_LOG_TAIL_LINES);
    expect(lines.at(-2)).toBe("run 1 line 99");
    expect(lines.at(-1)).toMatch(/^ready with /);
    expect(out).not.toContain(SECRET);
    expect(out).not.toContain("\u001b");
    expect(await run("/mcp log my server")).toBe(out);
    // The one local server needs no name
    expect(await run("/mcp log")).toBe(out);
    expect((await run("/mcp log My Server 5")).split("\n")).toHaveLength(6);
    expect(await run("/mcp log My Server 101")).toContain(
      "its output since it started (101 lines)",
    );
    expect(await run("/mcp log other")).toBe(
      "No MCP server named other. Servers: My Server",
    );
  });

  it("starts empty on a restart and stays after a stop", async () => {
    await start("srv", { LINES_TO_WRITE: "2" });
    await service.restartServer("srv");
    await vi.waitFor(async () =>
      expect(await run("/mcp log srv")).toContain("ready"),
    );
    const out = await run("/mcp log srv");
    expect(out).toContain("srv: its output since it started (3 lines)");
    expect(out).toContain("run 2 line 0");
    expect(out).not.toContain("run 1 ");

    await service.stopServer("srv");
    expect(await run("/mcp log srv")).toBe(out);
    await vi.waitFor(() => expect(pids().some(isRunning)).toBe(false));
  });

  it("has what a server wrote that did not start", async () => {
    await start("broken", { FAIL: "1" });
    expect(service.getState().connections[0].status).toBe("error");
    await vi.waitFor(async () =>
      expect(await run("/mcp log broken")).toContain("ready with"),
    );
    expect(await run("/mcp log broken")).not.toContain(SECRET);
  });
});

describe("the text of /mcp log", () => {
  const state = (...configs: object[]) =>
    ({
      getState: () => ({ connections: configs.map((config) => ({ config })) }),
      getServerLog: () => undefined,
    }) as never;

  it("says why there is nothing to print", () => {
    expect(mcpLogText(undefined, ["a"])).toBe("No MCP servers configured.");
    const remote = { name: "web", url: "https://example.com/mcp" };
    expect(mcpLogText(state(remote), ["web"])).toContain(
      "web is reached over the network and has no log.",
    );
    const two = state({ name: "a", command: "x" }, { name: "b", command: "y" });
    expect(mcpLogText(two, [])).toBe("Usage: /mcp log <server>. Servers: a, b");
    expect(mcpLogText(two, ["a"])).toContain("a was not started");
    expect(mcpLogTail("a", { text: "", truncated: false, lines: 0 })).toBe(
      "a has written nothing to its error output since it started.",
    );
  });

  it("keeps long output short, and always the newest line", () => {
    const long = "w".repeat(MCP_LOG_TAIL_CHARS / 2);
    const view = (lines: string[]) => ({
      text: lines.join("\n"),
      truncated: false,
      lines: lines.length,
    });
    expect(mcpLogTail("a", view([long, long, "end"])).split("\n")).toEqual([
      "a: the end of its output (2 lines; /mcp log a 80 shows more)",
      long,
      "end",
    ]);
    const huge = "w".repeat(MCP_LOG_TAIL_CHARS * 2);
    expect(mcpLogTail("a", view(["x", huge])).split("\n")[1]).toBe(huge);
  });
});

describe("the log kept for a connection", () => {
  it("joins a character split between chunks", () => {
    const conn = {};
    const write = startServerLog(conn, {});
    const bytes = Buffer.from("grüße\n");
    write(bytes.subarray(0, 3));
    write(bytes.subarray(3));
    expect(serverLogOf(conn)?.text).toBe("grüße");
    expect(serverLogOf({})).toBeUndefined();
  });

  it("masks a secret that control codes split", () => {
    const conn = {};
    const write = startServerLog(conn, { SERVER_API_KEY: SECRET });
    write(`key ${SECRET.slice(0, 5)}\u001b[1m${SECRET.slice(5)}\u0007\n`);
    write("\u001b]0;title never ends\nnext\tline\n");
    const text = serverLogOf(conn)!.text;
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain(SECRET.slice(5));
    expect(text).not.toMatch(/[\u0007\u001b]/);
    expect(text.endsWith("next\tline")).toBe(true);
  });
});
