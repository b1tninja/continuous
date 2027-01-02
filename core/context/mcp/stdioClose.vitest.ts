import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import MCPConnection from "./MCPConnection";
import { closeShimServers, settleStdioClose } from "./stdioClose";

vi.mock("../../util/shellPath", () => ({
  getEnvPathFromUserShell: vi.fn().mockResolvedValue(undefined),
}));

function fakeChild() {
  const stream = () => ({ destroy: vi.fn() });
  return Object.assign(new EventEmitter(), {
    pid: 4242,
    kill: vi.fn(() => true),
    unref: vi.fn(),
    stdin: stream(),
    stdout: stream(),
    stderr: stream(),
  });
}

/** Closes as the SDK's transport does, without its waits. */
class FakeTransport {
  onclose?: () => void;
  onmessage?: (message: unknown) => void;
  closes = 0;
  constructor(
    public _process: ReturnType<typeof fakeChild> | undefined,
    private script: (child: ReturnType<typeof fakeChild>) => Promise<void>,
  ) {
    _process?.on("close", () => this.onclose?.());
  }
  stderr = { end: vi.fn() };
  async start() {}
  async close() {
    this.closes++;
    const child = this._process;
    this._process = undefined;
    if (child) await this.script(child);
  }
}

const kills = async (child: ReturnType<typeof fakeChild>) => {
  child.kill();
  child.kill();
};

describe("settleStdioClose", () => {
  it("makes a second caller wait for the close that is running", async () => {
    const child = fakeChild();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const transport = settleStdioClose(
      new FakeTransport(child, async (c) => {
        await gate;
        c.emit("close");
      }),
      { platform: "linux" },
    );
    const onclose = (transport.onclose = vi.fn());
    const first = transport.close();
    let second = false;
    const again = transport.close().then(() => (second = true));
    await new Promise((r) => setTimeout(r, 20));
    expect(second).toBe(false);
    release();
    await Promise.all([first, again]);
    expect(transport.closes).toBe(1);
    expect(onclose).toHaveBeenCalledTimes(1);
  });

  it("waits for a process that closes after the SDK returned", async () => {
    const child = fakeChild();
    const transport = settleStdioClose(
      new FakeTransport(child, async (c) => {
        setTimeout(() => c.emit("close"), 30);
      }),
      { platform: "linux", settleMs: 5_000 },
    );
    const onclose = (transport.onclose = vi.fn());
    await transport.close();
    expect(onclose).toHaveBeenCalledTimes(1);
    expect(child.stdout.destroy).not.toHaveBeenCalled();
  });

  it("lets go once of a process that never closes", async () => {
    const child = fakeChild();
    const transport = settleStdioClose(
      new FakeTransport(child, async () => {}),
      { platform: "linux", settleMs: 20 },
    );
    const onclose = (transport.onclose = vi.fn());
    transport.onmessage = vi.fn();
    await transport.close();
    expect(onclose).toHaveBeenCalledTimes(1);
    expect(child.stdout.destroy).toHaveBeenCalled();
    expect(transport.stderr.end).toHaveBeenCalled();
    expect(transport.onmessage).toBeUndefined();
    child.emit("close");
    await transport.close();
    expect(onclose).toHaveBeenCalledTimes(1);
  });

  it("kills the whole tree once on Windows", async () => {
    const child = fakeChild();
    const killOne = child.kill;
    const killTree = vi.fn((_c: ChildProcess, _s: NodeJS.Signals) => {
      setTimeout(() => child.emit("close"), 10);
    });
    const transport = settleStdioClose(new FakeTransport(child, kills), {
      platform: "win32",
      killTree,
      settleMs: 5_000,
    });
    await transport.close();
    expect(killTree).toHaveBeenCalledTimes(1);
    expect(killTree.mock.calls[0][0].pid).toBe(4242);
    expect(killOne).not.toHaveBeenCalled();
    // What is left when the tree cannot be killed is the one process
    killTree.mock.calls[0][0].kill("SIGKILL");
    expect(killOne).toHaveBeenCalledTimes(1);
  });

  it("closes servers behind cmd.exe before the host exits", async () => {
    const closeAll = vi.fn(async () => {});
    await closeShimServers(closeAll);
    expect(closeAll).not.toHaveBeenCalled();

    const make = async (spawnfile: string) => {
      const transport = settleStdioClose(
        new FakeTransport(
          Object.assign(fakeChild(), { spawnfile }),
          async (c) => {
            c.emit("close");
          },
        ),
        { platform: "win32", trackForExit: true },
      );
      await transport.start();
      return transport;
    };
    const shim = await make("C:\\Windows\\system32\\cmd.exe");
    const direct = await make("C:\\node\\node.exe");
    await closeShimServers(closeAll);
    expect(closeAll).toHaveBeenCalledTimes(1);
    expect(shim.closes).toBe(1);
    expect(direct.closes).toBe(0);
    await closeShimServers(closeAll);
    expect(closeAll).toHaveBeenCalledTimes(1);
  });

  it("leaves the SDK's own kill alone elsewhere", async () => {
    const child = fakeChild();
    const killTree = vi.fn();
    const transport = settleStdioClose(
      new FakeTransport(child, async (c) => {
        await kills(c);
        c.emit("close");
      }),
      { platform: "linux", killTree },
    );
    await transport.close();
    expect(killTree).not.toHaveBeenCalled();
    expect(child.kill).toHaveBeenCalledTimes(2);
  });

  it("passes on the close of a transport that never started", async () => {
    const transport = settleStdioClose(
      new FakeTransport(undefined, async () => {}),
    );
    const onclose = (transport.onclose = vi.fn());
    await transport.close();
    expect(transport.closes).toBe(1);
    expect(onclose).not.toHaveBeenCalled();
    const standIn = {} as FakeTransport;
    expect(settleStdioClose(standIn)).toBe(standIn);
  });
});

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe.runIf(process.platform === "win32")(
  "a node server behind an npx.cmd-style shim on Windows",
  () => {
    const MOCK = path.join(__dirname, "mockStubbornMcpServer.mjs");
    let dir: string;
    let conn: MCPConnection | undefined;
    const pids = () => {
      const file = path.join(dir, "pids");
      return fs.existsSync(file)
        ? fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map(Number)
        : [];
    };

    beforeEach(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-shim-close-"));
      // Laid out as npm's npx.cmd is: cmd.exe runs node and waits for it
      fs.writeFileSync(
        path.join(dir, "npx.cmd"),
        [
          "@ECHO OFF",
          "SETLOCAL",
          `SET "NODE_EXE=${process.execPath}"`,
          `"%NODE_EXE%" "${MOCK}" %*`,
          "",
        ].join("\r\n"),
      );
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

    it("is gone after a close although it ignores the end of its input", async () => {
      conn = new MCPConnection({
        name: "shim",
        id: "shim",
        type: "stdio",
        command: path.join(dir, "npx.cmd"),
        args: [dir, "stubborn"],
        timeout: 20_000,
        requestOptions: { useSystemCa: false },
      });
      await conn.connectClient(true, new AbortController().signal);
      expect(conn.errors).toEqual([]);
      const [node] = pids();
      const shim: number = (conn as any).transport.pid;
      expect(shim).not.toBe(node);
      expect(isRunning(node)).toBe(true);

      await conn.disconnect();

      expect(conn.client.transport).toBeUndefined();
      const end = Date.now() + 10_000;
      while (isRunning(node) && Date.now() < end) {
        await new Promise((r) => setTimeout(r, 50));
      }
      expect(isRunning(node)).toBe(false);
      expect(isRunning(shim)).toBe(false);
    }, 60_000);

    it("is gone when the host closes its servers before exiting", async () => {
      const transport = settleStdioClose(
        new StdioClientTransport({
          command: path.join(dir, "npx.cmd"),
          args: [dir, "stubborn"],
          stderr: "pipe",
        }),
        { trackForExit: true },
      );
      await transport.start();
      const end = Date.now() + 15_000;
      while (!pids().length && Date.now() < end) {
        await new Promise((r) => setTimeout(r, 50));
      }
      const [node] = pids();
      await closeShimServers(undefined, 10_000);
      expect(transport.pid).toBeNull();
      while (isRunning(node) && Date.now() < end + 10_000) {
        await new Promise((r) => setTimeout(r, 50));
      }
      expect(isRunning(node)).toBe(false);
    }, 60_000);
  },
);
