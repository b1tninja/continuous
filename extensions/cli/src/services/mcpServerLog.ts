import { StringDecoder } from "node:string_decoder";

import {
  StdioLogBuffer,
  type StdioLogView,
} from "core/context/mcp/stdioLog.js";
import { stripAnsi } from "core/util/ansi.js";

/*
  What a local MCP server wrote to stderr in its current run, for
  `/mcp log <server>`: the same bounded line buffer the editor's Show log
  reads (core/context/mcp/stdioLog.ts). It is held beside the connection and
  never on it, because a connection's fields are published with the service's
  state and this text is masked only when it is read. A restart makes a new
  connection, so its log starts empty.
*/

const logs = new WeakMap<
  object,
  { buffer: StdioLogBuffer; env: Record<string, string> }
>();

/** Control characters other than tab and newline. */
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g;

/** The text without what would steer the terminal it is printed to. */
function plainText(text: string): string {
  return text
    .split("\n")
    .map((line) => stripAnsi(line).replace(CONTROL, ""))
    .join("\n");
}

/**
 * Starts an empty log for this connection. Returns what takes the chunks of
 * the server's stderr. `env` is what the server was started with: its secret
 * values are masked when the log is read.
 */
export function startServerLog(
  connection: object,
  env: Record<string, string>,
): (chunk: Buffer | string) => void {
  const buffer = new StdioLogBuffer();
  logs.set(connection, { buffer, env });
  // A character can be split between two chunks
  const decoder = new StringDecoder("utf8");
  return (chunk) =>
    buffer.append(typeof chunk === "string" ? chunk : decoder.write(chunk));
}

/** The masked log of a connection; undefined when it started no process. */
export function serverLogOf(
  connection: object | undefined,
): StdioLogView | undefined {
  const log = connection && logs.get(connection);
  return log ? log.buffer.view(log.env, plainText) : undefined;
}
