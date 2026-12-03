import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  connectTimeoutMs,
  DEFAULT_CONNECT_TIMEOUT_MS,
  McpConnectTimeoutError,
  toolCallOptions,
  withTimeout,
} from "./mcpDeadlines.js";

describe("connectTimeoutMs", () => {
  it("is 20 seconds when the entry sets nothing", () => {
    expect(connectTimeoutMs({})).toBe(20_000);
    expect(DEFAULT_CONNECT_TIMEOUT_MS).toBe(20_000);
  });

  it("uses connectionTimeout", () => {
    expect(connectTimeoutMs({ connectionTimeout: 5000 })).toBe(5000);
  });

  it("ignores a value that is not a positive number", () => {
    expect(connectTimeoutMs({ connectionTimeout: 0 })).toBe(20_000);
    expect(connectTimeoutMs({ connectionTimeout: -1 })).toBe(20_000);
    expect(connectTimeoutMs({ connectionTimeout: Number.NaN })).toBe(20_000);
    expect(connectTimeoutMs({ connectionTimeout: "9" as never })).toBe(20_000);
  });
});

describe("toolCallOptions", () => {
  it("prefers toolTimeout", () => {
    expect(
      toolCallOptions({ toolTimeout: 120_000, connectionTimeout: 5000 }),
    ).toEqual({ timeout: 120_000 });
  });

  it("falls back to connectionTimeout, as the editor does", () => {
    expect(toolCallOptions({ connectionTimeout: 90_000 })).toEqual({
      timeout: 90_000,
    });
  });

  it("falls back to the SDK limit of 60 seconds", () => {
    expect(toolCallOptions({})).toEqual({ timeout: 60_000 });
  });
});

describe("withTimeout", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("resolves with the work and clears its timer", async () => {
    const result = withTimeout(
      Promise.resolve("ok"),
      1000,
      () => new Error("t"),
    );
    await expect(result).resolves.toBe("ok");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("passes the work's own failure on and clears its timer", async () => {
    const result = withTimeout(
      Promise.reject(new Error("boom")),
      1000,
      () => new Error("t"),
    );
    await expect(result).rejects.toThrow("boom");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("rejects when the work does not finish in time", async () => {
    const result = withTimeout(
      new Promise<string>(() => {}),
      1000,
      () => new McpConnectTimeoutError("slow", 1000),
    );
    const caught = result.catch((e) => e);
    await vi.advanceTimersByTimeAsync(999);
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    const error = await caught;
    expect(error).toBeInstanceOf(McpConnectTimeoutError);
    expect(error.message).toContain("slow did not connect within 1 seconds");
  });

  it("hands a late result to onLate and drops a late failure", async () => {
    let finish!: (v: string) => void;
    const late = vi.fn();
    const result = withTimeout(
      new Promise<string>((r) => (finish = r)),
      10,
      () => new Error("t"),
      late,
    );
    const caught = result.catch((e) => e);
    await vi.advanceTimersByTimeAsync(10);
    await caught;
    finish("client");
    await vi.advanceTimersByTimeAsync(0);
    expect(late).toHaveBeenCalledWith("client");

    let fail!: (e: Error) => void;
    const result2 = withTimeout(
      new Promise<string>((_, r) => (fail = r)),
      10,
      () => new Error("t2"),
      late,
    );
    const caught2 = result2.catch((e) => e);
    await vi.advanceTimersByTimeAsync(10);
    await caught2;
    fail(new Error("late failure"));
    await vi.advanceTimersByTimeAsync(0);
    expect(late).toHaveBeenCalledTimes(1);
  });
});
