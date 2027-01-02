import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { InternalStdioMcpOptions } from "../..";
import MCPConnection from "./MCPConnection";

vi.mock("../../util/shellPath", () => ({
  getEnvPathFromUserShell: vi.fn().mockResolvedValue(undefined),
}));

/*
  Connecting again right after a local server was killed or closed (FU57).
  The SDK's client stays attached to a transport until the server's process
  has emitted "close", and refuses a second connect until then. Real child
  processes: mockStubbornMcpServer.mjs, started with this node.
*/

const MOCK = path.join(__dirname, "mockStubbornMcpServer.mjs");

let dir: string;
let conn: MCPConnection | undefined;

function server(mode: string): MCPConnection {
  const options: InternalStdioMcpOptions = {
    name: "stubborn",
    id: "stubborn",
    type: "stdio",
    command: process.execPath,
    args: [MOCK, dir, mode],
    timeout: 20_000,
    requestOptions: { useSystemCa: false },
  };
  conn = new MCPConnection(options);
  return conn;
}

const connect = (c: MCPConnection, force = true) =>
  c.connectClient(force, new AbortController().signal);

function pids(): number[] {
  try {
    return fs
      .readFileSync(path.join(dir, "pids"), "utf8")
      .split("\n")
      .filter(Boolean)
      .map(Number);
  } catch {
    return [];
  }
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function until(what: () => boolean, ms = 10_000) {
  const end = Date.now() + ms;
  while (!what()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 20));
  }
}

/** The pid of the server the connection talks to now. */
const servedBy = (c: MCPConnection) =>
  Number(c.client.getServerVersion()?.version);

async function expectServedByNewProcess(c: MCPConnection, old: number) {
  expect(c.errors).toEqual([]);
  expect(c.status).toBe("connected");
  const now = servedBy(c);
  expect(now).not.toBe(old);
  expect(pids()).toContain(now);
  await expect(c.client.ping()).resolves.toEqual({});
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-reconnect-"));
});

afterEach(async () => {
  for (const pid of pids()) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // gone already
    }
  }
  await conn?.dispose();
  conn = undefined;
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}, 20_000);

describe("connecting again right after a local server ended", () => {
  it("succeeds when the server was killed a moment ago", async () => {
    const c = server("normal");
    await connect(c);
    const [pid] = pids();
    process.kill(pid, "SIGKILL");
    await connect(c);
    await expectServedByNewProcess(c, pid);
  }, 40_000);

  it("succeeds as soon as the stop was noticed", async () => {
    const c = server("normal");
    await connect(c);
    const [pid] = pids();
    process.kill(pid, "SIGKILL");
    await until(() => c.status !== "connected");
    await connect(c, false);
    await expectServedByNewProcess(c, pid);
  }, 40_000);

  it("waits for a disconnect that is still closing the server", async () => {
    const c = server("slow");
    await connect(c);
    const [pid] = pids();
    const disconnecting = c.disconnect();
    await connect(c);
    await disconnecting;
    await expectServedByNewProcess(c, pid);
  }, 40_000);

  it("waits when a second refresh overtakes the first while it closes", async () => {
    const c = server("slow");
    await connect(c);
    const [pid] = pids();
    const transport = (c as any).transport;
    const first = connect(c);
    await until(() => transport.pid === null);
    await connect(c);
    await first;
    await expectServedByNewProcess(c, pid);
  }, 40_000);

  it("waits for the close that follows a refused handshake", async () => {
    const c = server("refuse");
    await connect(c);
    expect(c.status).toBe("error");
    expect(c.errors[0]).toContain("not now");
    await connect(c);
    await expectServedByNewProcess(c, pids()[0]);
  }, 40_000);

  it("succeeds after a server that had to be killed by force", async () => {
    const c = server("stubborn");
    await connect(c);
    const [pid] = pids();
    await connect(c);
    await expectServedByNewProcess(c, pid);
    await until(() => !isRunning(pid));
  }, 40_000);

  it("succeeds when something the server started keeps its output open", async () => {
    const c = server("holder");
    await connect(c);
    const [pid, holder] = pids();
    fs.writeFileSync(path.join(dir, "exit"), "");
    await until(() => !isRunning(pid));
    await connect(c);
    await expectServedByNewProcess(c, pid);
    // The old transport closing late leaves the new one attached
    process.kill(holder, "SIGKILL");
    await new Promise((r) => setTimeout(r, 300));
    await expectServedByNewProcess(c, pid);
  }, 40_000);
});
