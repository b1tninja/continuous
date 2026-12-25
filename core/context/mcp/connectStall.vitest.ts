import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { InternalMcpOptions } from "../..";
import MCPConnection from "./MCPConnection";

const options = {
  id: "s",
  name: "stalled",
  command: "node",
  args: ["-e", "setInterval(() => {}, 1000)"],
  timeout: 20_000,
} as InternalMcpOptions;

const never = () => new Promise<never>(() => {});
// The editor never answers, so the connection waits at its first step and no
// process is started: only the timer is under test.
const silentIde = new Proxy({}, { get: () => never }) as never;

describe("a connection timeout allows for this process being held up", () => {
  let clock: number;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    clock = 1_700_000_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => clock);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("does not fail a connection whose timer fired late, and says so when it does fail", async () => {
    const conn = new MCPConnection(options, { ide: silentIde });
    const connecting = conn.connectClient(true, new AbortController().signal);
    await vi.advanceTimersByTimeAsync(0);
    expect(conn.status).toBe("connecting");

    // The process was held up for 30 s: the 20 s timer fires 10 s late
    clock += 30_000;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(conn.status).toBe("connecting");
    expect(conn.errors).toEqual([]);
    expect(conn.getStdioLog()?.text ?? "").toContain("held up for 10 s");

    // Nothing holds it up now; the server (here: the editor) stays silent, so
    // the time it was given back runs out on time
    clock += 10_000;
    await vi.advanceTimersByTimeAsync(10_000);
    await connecting;
    expect(conn.status).toBe("error");
    const text = conn.errors.join("\n");
    expect(text).toContain("Connection timed out while waiting for");
    expect(text).toContain("held up for 10 s while this ran");
    expect(text).toContain("the server may be fine");
    await conn.dispose();
  });

  it("a silent server on a window that was not held up fails exactly as before", async () => {
    const conn = new MCPConnection(options, { ide: silentIde });
    const connecting = conn.connectClient(true, new AbortController().signal);
    await vi.advanceTimersByTimeAsync(0);
    clock += 20_000;
    await vi.advanceTimersByTimeAsync(20_000);
    await connecting;
    expect(conn.status).toBe("error");
    const text = conn.errors.join("\n");
    expect(text).toContain("Connection timed out while waiting for");
    expect(text).not.toContain("held up");
    await conn.dispose();
  });
});
