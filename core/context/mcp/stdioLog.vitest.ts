import { describe, expect, it } from "vitest";

import {
  STDIO_LOG_LINE_MAX,
  STDIO_LOG_MAX_BYTES,
  StdioLogBuffer,
  stdioLogFor,
} from "./stdioLog";

// Assembled at run time so this file holds no literal that looks like a key.
const ENV_SECRET = "hunter2-but-longer-9Zq";
const PASSWORD = "s3cr3tPassw0rdZ";

describe("StdioLogBuffer", () => {
  it("is empty until something is appended", () => {
    const b = new StdioLogBuffer();
    expect(b.isEmpty).toBe(true);
    expect(b.view()).toEqual({ text: "", truncated: false, lines: 0 });
    b.append("x\n");
    expect(b.isEmpty).toBe(false);
  });

  it("keeps lines in order and joins a line split across chunks", () => {
    const b = new StdioLogBuffer();
    b.append("one\ntw");
    b.append("o\r\nthree");
    expect(b.view()).toEqual({
      text: "one\ntwo\nthree",
      truncated: false,
      lines: 3,
    });
  });

  it("caps by bytes, keeps the newest whole lines and says it truncated", () => {
    const b = new StdioLogBuffer(100, 50);
    for (let i = 0; i < 100; i++) b.append(`line ${i}\n`);
    const { text, truncated, lines } = b.view();
    expect(truncated).toBe(true);
    expect(text.endsWith("line 99")).toBe(true);
    expect(text).not.toContain("line 0\n");
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(100);
    expect(lines).toBe(text.split("\n").length);
    // Every kept line is whole
    for (const l of text.split("\n")) expect(l).toMatch(/^line \d+$/);
  });

  it("holds about 1 MiB by default, however much is written", () => {
    const b = new StdioLogBuffer();
    const line = "x".repeat(99);
    for (let i = 0; i < 40_000; i++) b.append(`${line}\n`);
    const { text, truncated } = b.view();
    expect(truncated).toBe(true);
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(STDIO_LOG_MAX_BYTES);
    expect(Buffer.byteLength(text)).toBeGreaterThan(STDIO_LOG_MAX_BYTES - 1000);
  });

  it("clips a runaway line without losing the lines around it", () => {
    const b = new StdioLogBuffer();
    b.append("before\n");
    b.append(`${"word ".repeat(STDIO_LOG_LINE_MAX)}\n`);
    b.append("after\n");
    const { text, truncated } = b.view();
    expect(truncated).toBe(true);
    const lines = text.split("\n");
    expect(lines[0]).toBe("before");
    expect(lines[1].endsWith("[...]")).toBe(true);
    expect(lines[1].length).toBeLessThan(STDIO_LOG_LINE_MAX + 10);
    expect(lines[2]).toBe("after");
  });

  it("does not grow on a line that never ends", () => {
    const b = new StdioLogBuffer();
    for (let i = 0; i < 100; i++) b.append("y ".repeat(STDIO_LOG_LINE_MAX));
    expect(b.view().text.length).toBeLessThan(STDIO_LOG_LINE_MAX + 10);
  });

  it("masks a value of the server's own environment, whatever its shape", () => {
    const b = new StdioLogBuffer();
    b.append(`connecting with ${ENV_SECRET}\n`);
    const out = b.view({ API_KEY: ENV_SECRET }).text;
    expect(out).toContain("connecting with");
    expect(out).not.toContain(ENV_SECRET);
  });

  it("masks credentials in a URL", () => {
    const b = new StdioLogBuffer();
    b.append(`fetching https://admin:${PASSWORD}@db.internal.example/data\n`);
    const out = b.view().text;
    expect(out).not.toContain(PASSWORD);
    expect(out).toContain("db.internal.example");
  });

  it("masks with the environment given at read time, not at write time", () => {
    const b = new StdioLogBuffer();
    b.append(`token ${ENV_SECRET}\n`);
    expect(b.view().text).toContain(ENV_SECRET);
    expect(b.view({ TOKEN: ENV_SECRET }).text).not.toContain(ENV_SECRET);
  });
});

describe("stdioLogFor", () => {
  it("answers an unknown server and a remote one with the empty log", () => {
    const empty = { text: "", truncated: false, lines: 0 };
    expect(stdioLogFor(undefined)).toEqual(empty);
    expect(stdioLogFor({ getStdioLog: () => undefined })).toEqual(empty);
  });

  it("passes a local server's log through", () => {
    const log = { text: "a", truncated: false, lines: 1 };
    expect(stdioLogFor({ getStdioLog: () => log })).toBe(log);
  });
});
