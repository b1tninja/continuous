import * as fs from "node:fs";
import * as path from "node:path";

import { McpLifecycleEvent } from "./lifecycleEvents";

/**
 * The events of every MCP server in a file that survives a window reload, so
 * what happened can be read after the fact (the in-memory history of a
 * connection is gone with it).
 *
 * One JSON object per line, appended. When the file passes `maxBytes` it is
 * moved to `mcp-events.1.jsonl` (replacing the one before), so the two files
 * together stay within about twice the cap. A write never throws and never
 * waits for anything: a log must not break a connection.
 *
 * Only the server's id and name, the time, the kind and the already scrubbed
 * detail are written: no arguments, environment or headers exist here.
 */

export const MCP_EVENT_FILE = "mcp-events.jsonl";
export const MCP_EVENT_FILE_MAX_BYTES = 1024 * 1024;

export interface McpEventSink {
  write(server: { id: string; name: string }, event: McpLifecycleEvent): void;
}

export interface McpEventFileRecord {
  server: string;
  id: string;
  at: number;
  lastAt: number;
  kind: string;
  detail?: string;
  durationMs?: number;
  count: number;
}

export function createMcpEventFile(
  dir: string,
  maxBytes: number = MCP_EVENT_FILE_MAX_BYTES,
): McpEventSink {
  const file = path.join(dir, MCP_EVENT_FILE);
  const rotated = path.join(dir, MCP_EVENT_FILE.replace(".jsonl", ".1.jsonl"));
  return {
    write(server, event) {
      try {
        fs.mkdirSync(dir, { recursive: true });
        let size = 0;
        try {
          size = fs.statSync(file).size;
        } catch {
          // not there yet
        }
        if (size >= maxBytes) {
          try {
            fs.rmSync(rotated, { force: true });
            fs.renameSync(file, rotated);
          } catch {
            // keep appending to the one file rather than lose events
          }
        }
        const record: McpEventFileRecord = {
          server: server.name,
          id: server.id,
          at: event.at,
          lastAt: event.lastAt,
          kind: event.kind,
          detail: event.detail,
          durationMs: event.durationMs,
          count: event.count,
        };
        fs.appendFileSync(file, JSON.stringify(record) + "\n");
      } catch {
        // never breaks a connection
      }
    },
  };
}

/** The records in one file, oldest first; a torn or unreadable line is skipped. */
export function readMcpEventFile(file: string): McpEventFileRecord[] {
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    return [];
  }
  const out: McpEventFileRecord[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const rec = JSON.parse(line);
      if (rec && typeof rec === "object" && typeof rec.kind === "string") {
        out.push(rec as McpEventFileRecord);
      }
    } catch {
      // a torn last line after a crash
    }
  }
  return out;
}

let sink: McpEventSink | undefined;

/** Where connections write their events; undefined (the default) writes nowhere. */
export function setMcpEventSink(next: McpEventSink | undefined): void {
  sink = next;
}

export function getMcpEventSink(): McpEventSink | undefined {
  return sink;
}
