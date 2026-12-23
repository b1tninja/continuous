import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { InternalMcpOptions } from "../..";
import MCPConnection from "./MCPConnection";

const options = {
  id: "datadog",
  name: "Datadog",
  type: "stdio",
  command: "datadog-mcp",
} as InternalMcpOptions;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-22T12:00:00Z"));
});
afterEach(() => vi.useRealTimers());

describe("a server's status says since when it has had it", () => {
  it("has no time before the first change", () => {
    const c = new MCPConnection(options);
    expect(c.getStatus().statusSince).toBeUndefined();
  });

  it("is the time of the change", () => {
    const c = new MCPConnection(options);
    c.status = "connecting";
    const t = Date.now();
    vi.advanceTimersByTime(5_000);
    c.status = "error";
    expect(c.getStatus().status).toBe("error");
    expect(c.getStatus().statusSince).toBe(t + 5_000);
  });

  it("does not move when the status is set to what it already is", () => {
    const c = new MCPConnection(options);
    c.status = "error";
    const since = c.getStatus().statusSince;
    vi.advanceTimersByTime(60_000);
    c.status = "error";
    expect(c.getStatus().statusSince).toBe(since);
  });

  it("moves with each real change", () => {
    const c = new MCPConnection(options);
    c.status = "connected";
    vi.advanceTimersByTime(60_000);
    c.status = "error";
    const down = c.getStatus().statusSince!;
    vi.advanceTimersByTime(30_000);
    c.status = "connecting";
    expect(c.getStatus().statusSince).toBe(down + 30_000);
  });

  it("is not given while connected, so a server that returns reads as it did", () => {
    const c = new MCPConnection(options);
    c.status = "connected";
    const before = JSON.stringify(c.getStatus());
    vi.advanceTimersByTime(60_000);
    c.status = "error";
    vi.advanceTimersByTime(5_000);
    c.status = "connected";
    expect(c.getStatus().statusSince).toBeUndefined();
    expect(JSON.stringify(c.getStatus())).toBe(before);
  });
});
