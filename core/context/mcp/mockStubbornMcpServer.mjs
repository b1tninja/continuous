/*
  Test helper: a tiny MCP server over stdio whose first run does not go away
  when its input ends. Started as `node mockStubbornMcpServer.mjs <dir> <mode>`.

  Each run appends its pid to `<dir>/pids`. Only the first run misbehaves:
  stubborn  ignores the end of its input and SIGTERM
  slow      exits 300 ms after its input ends
  refuse    answers the handshake with an error and exits 300 ms after its
            input ends
  holder    starts a child that keeps its output open, then exits once
            `<dir>/exit` exists
  Later runs exit when their input ends. Every process ends by itself after
  a minute, so a test that died leaves nothing behind for long.
*/
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";

const [dir, wanted] = process.argv.slice(2);
const pidFile = path.join(dir, "pids");
const first = !fs.existsSync(pidFile);
const mode = first ? wanted : "normal";
fs.appendFileSync(pidFile, `${process.pid}\n`);
setTimeout(() => process.exit(0), 60_000).unref();

if (mode === "stubborn") {
  process.on("SIGTERM", () => {});
  setInterval(() => {}, 1000);
}
if (mode === "holder") {
  // Detached, so that on Windows it outlives this process
  const holder = spawn(
    process.execPath,
    ["-e", "setTimeout(() => {}, 60000)"],
    { stdio: ["ignore", "inherit", "inherit"], detached: true },
  );
  fs.appendFileSync(pidFile, `${holder.pid}\n`);
  holder.unref();
  const watch = setInterval(() => {
    if (fs.existsSync(path.join(dir, "exit"))) {
      clearInterval(watch);
      process.exit(0);
    }
  }, 20);
  watch.unref();
}
if (mode === "slow" || mode === "refuse") {
  const keep = setInterval(() => {}, 1000);
  process.stdin.on("end", () => {
    setTimeout(() => {
      clearInterval(keep);
      process.exit(0);
    }, 300);
  });
}

function send(msg) {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");
}

const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  const msg = JSON.parse(line);
  if (msg.id === undefined) return;
  if (msg.method === "initialize" && mode === "refuse") {
    return send({ id: msg.id, error: { code: -32000, message: "not now" } });
  }
  if (msg.method === "initialize") {
    return send({
      id: msg.id,
      result: {
        protocolVersion: msg.params.protocolVersion,
        capabilities: {},
        serverInfo: { name: "stubborn", version: String(process.pid) },
      },
    });
  }
  send({ id: msg.id, result: {} });
});
