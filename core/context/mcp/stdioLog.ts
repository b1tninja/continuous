import { scrubForDisk } from "../../util/secretScan";
import { secretValuesFromEnv } from "../../util/secretScan/envValues";
import { knownValueMatcher } from "../../util/secretScan/knownValues";

/**
 * How much of a running stdio server's stderr the Logs view can show.
 * plans/ROADMAP.md MCPW19 asks for 1 MiB, line based. A server can log without
 * limit for as long as it runs, so the oldest whole lines go first when the
 * total passes the cap. A single line is clipped at `STDIO_LOG_LINE_MAX`, so
 * one runaway line (a minified blob, a progress bar redrawn without newlines)
 * cannot push everything else out.
 */
export const STDIO_LOG_MAX_BYTES = 1024 * 1024;
export const STDIO_LOG_LINE_MAX = 16 * 1024;

export interface StdioLogView {
  /** The retained lines, masked, joined with newlines. */
  text: string;
  /** Older output was dropped, or a line was clipped, to stay within the cap. */
  truncated: boolean;
  /** How many lines `text` holds. */
  lines: number;
}

/**
 * A bounded line buffer for the whole life of one connection. It stores what
 * the server wrote and masks only when read (`view`), with the server's
 * current environment, so nothing leaves core unmasked.
 */
export class StdioLogBuffer {
  private lines: string[] = [];
  private first = 0;
  private bytes = 0;
  // The unfinished last line: a chunk can end in the middle of one
  private partial = "";
  private dropped = false;

  constructor(
    private readonly maxBytes = STDIO_LOG_MAX_BYTES,
    private readonly maxLine = STDIO_LOG_LINE_MAX,
  ) {}

  append(chunk: string): void {
    const parts = (this.partial + chunk).split(/\r\n|\n|\r/);
    this.partial = parts.pop() ?? "";
    if (this.partial.length > this.maxLine) {
      // Keep a bounded stub, so a line that never ends cannot grow
      this.partial = this.clip(this.partial);
    }
    for (const line of parts) this.push(this.clip(line));
  }

  get isEmpty(): boolean {
    return this.first >= this.lines.length && this.partial === "";
  }

  /**
   * A line over the cap loses its tail, trimmed back to whitespace so a
   * credential cut in half leaves no readable fragment.
   */
  private clip(line: string): string {
    if (line.length <= this.maxLine) return line;
    this.dropped = true;
    return line.slice(0, this.maxLine).replace(/\S*$/, "") + " [...]";
  }

  private push(line: string): void {
    this.lines.push(line);
    this.bytes += Buffer.byteLength(line) + 1;
    while (this.bytes > this.maxBytes && this.first < this.lines.length - 1) {
      this.bytes -= Buffer.byteLength(this.lines[this.first]) + 1;
      this.lines[this.first++] = "";
      this.dropped = true;
    }
    // Compact now and then, so the array does not keep the dropped slots
    if (this.first > 1024 && this.first * 2 > this.lines.length) {
      this.lines = this.lines.slice(this.first);
      this.first = 0;
    }
  }

  /**
   * The retained lines with secrets masked. `env` is the environment the
   * server was started with: a server that echoes its own `API_KEY` is masked
   * even when the value has no recognisable shape. A line is the unit
   * dropped, so no line is cut in half by the cap. `clean` runs on the text
   * before it is masked, so that what it takes out cannot hide a secret.
   */
  view(
    env: Readonly<Record<string, string | undefined>> = {},
    clean?: (text: string) => string,
  ): StdioLogView {
    const held = this.lines.slice(this.first);
    if (this.partial !== "") held.push(this.partial);
    if (held.length === 0) return { text: "", truncated: false, lines: 0 };
    const known = knownValueMatcher(secretValuesFromEnv(env));
    const raw = held.join("\n");
    const text = scrubForDisk(clean ? clean(raw) : raw, "at-rest", { known });
    return { text, truncated: this.dropped, lines: held.length };
  }
}

const EMPTY_LOG: StdioLogView = { text: "", truncated: false, lines: 0 };

/**
 * The answer to `mcp/getLog`: the masked stderr of the running local server
 * with this id. A remote server and an id nobody has get the empty log, the
 * same as a local server that has written nothing: the card only asks for a
 * local one.
 */
export function stdioLogFor(
  connection: { getStdioLog(): StdioLogView | undefined } | undefined,
): StdioLogView {
  return connection?.getStdioLog() ?? EMPTY_LOG;
}
