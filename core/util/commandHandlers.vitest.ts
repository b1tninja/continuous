import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  clearCommandsForTests,
  finishCommand,
  recordOutput,
  registerCommand,
  setCommandOutputFolderForTests,
} from "./commandOutputStore";
import {
  commandOutputOf,
  commandsEndNotices,
  stopCommandById,
  watchCommands,
} from "./commandHandlers";

let folder: string;
beforeEach(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), "cmd-handlers-"));
  setCommandOutputFolderForTests(folder);
  clearCommandsForTests();
});
afterEach(() => {
  vi.useRealTimers();
  clearCommandsForTests();
  fs.rmSync(folder, { recursive: true, force: true });
});

describe("commandsEndNotices", () => {
  it("answers with the ended commands of the session and the ids core still knows", () => {
    const a = registerCommand({
      toolCallId: "call_a",
      command: "a",
      background: true,
    });
    registerCommand({ toolCallId: "call_b", command: "b", background: true });
    finishCommand(a, 0);
    const answer = commandsEndNotices(["call_a", "call_b", "call_gone"]);
    expect(answer.ended.map((e) => e.key)).toEqual(["call_a"]);
    expect(answer.known.sort()).toEqual(["call_a", "call_b"]);
  });
});

describe("commandOutputOf", () => {
  it("gives the last lines, plain and scrubbed, and says how many are not shown", () => {
    const r = registerCommand({ toolCallId: "c", command: "x" });
    recordOutput(
      r,
      Array.from({ length: 300 }, (_, i) => `\u001b[1mrow ${i}\u001b[0m`).join(
        "\n",
      ) + "\n",
      3000,
    );
    const out = commandOutputOf(r.id, 100)!;
    expect(out.lines).toHaveLength(100);
    expect(out.lines[99]).toBe("row 299");
    expect(out.moreLines).toBe(200);
    expect(commandOutputOf("cmd-99")).toBeUndefined();
  });
});

describe("stopCommandById", () => {
  it("stops a running command as the person and says whether it was running", async () => {
    const child = Object.assign(new EventEmitter(), { kill: vi.fn() });
    const r = registerCommand({
      toolCallId: "c",
      command: "serve",
      background: true,
      process: child as never,
    });
    const p = stopCommandById(r.id);
    child.emit("close", null);
    expect(await p).toEqual({ stopped: true });
    expect(r.stoppedBy).toBe("person");
    finishCommand(r, null, undefined, { signal: "SIGTERM" });
    expect(await stopCommandById(r.id)).toEqual({ stopped: false });
    expect(await stopCommandById("cmd-404")).toEqual({ stopped: false });
  });
});

describe("watchCommands", () => {
  it("tells the webview at once, then at most four times a second", () => {
    vi.useFakeTimers();
    const send = vi.fn();
    const off = watchCommands(send);
    const r = registerCommand({ toolCallId: "c", command: "x" });
    expect(send).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 20; i++)
      registerCommand({ toolCallId: `c${i}`, command: "y" });
    expect(send).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(300);
    expect(send).toHaveBeenCalledTimes(2);
    finishCommand(r, 0);
    vi.advanceTimersByTime(1000);
    expect(send).toHaveBeenCalledTimes(3);
    off();
    registerCommand({ toolCallId: "z", command: "z" });
    vi.advanceTimersByTime(1000);
    expect(send).toHaveBeenCalledTimes(3);
  });
});
