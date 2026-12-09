import { describe, expect, it } from "vitest";

import { killTargets, localPort, modelServerGate } from "./modelServerGate";

// A Python server under its engine launcher, as a local model runs
const server = () => [
  { pid: 4100, name: "python" },
  { pid: 4000, name: "basalt" },
];
const gate = (command: string, apiBase = "http://127.0.0.1:8088/v1") =>
  modelServerGate(command, { kind: "local" }, apiBase, server);

describe("a command that would stop the model's own server", () => {
  it.each([
    "Get-Process python -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue; Start-Sleep 2",
    "Get-Process -Name node,python | Stop-Process",
    "Stop-Process -Name python -Force",
    "Stop-Process -Force -Name py*",
    "Get-Process | Where-Object { $_.ProcessName -eq 'python' } | Stop-Process",
    "taskkill /F /IM python.exe",
    "taskkill //F //IM basalt.exe",
    "taskkill /PID 4100 /T /F",
    "Stop-Process -Id 4000",
    "kill -9 4100",
    "pkill -f pyth",
    "killall python",
  ])("is not run: %s", (command) => {
    expect(gate(command)).toContain("port 8088");
  });

  it.each([
    "Get-Process python",
    "Stop-Process -Id 999",
    "$p = Start-Process python -PassThru; Stop-Process -Id $p.Id",
    "taskkill /F /IM node.exe",
    "pkill -f vitest",
    "python scratch_big.py",
    "git log --grep kill",
  ])("is run: %s", (command) => {
    expect(gate(command)).toBeUndefined();
  });

  it("looks only at a model served from this machine", () => {
    expect(
      gate("killall python", "https://api.anthropic.com/v1"),
    ).toBeUndefined();
    expect(localPort("http://localhost:11434")).toBe(11434);
  });

  it("does not look when the command runs elsewhere", () => {
    expect(
      modelServerGate(
        "killall python",
        { kind: "container" },
        "http://localhost:1/v1",
        server,
      ),
    ).toBeUndefined();
  });

  it("finds no target in a command without a stop verb", () => {
    expect(killTargets("Get-Process -Name python")).toEqual({
      names: [],
      patterns: [],
      pids: [],
    });
  });
});
