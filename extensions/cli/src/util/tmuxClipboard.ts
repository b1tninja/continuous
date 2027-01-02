import { spawn } from "child_process";

import { shellChildEnv } from "../childEnv.js";

/**
 * Copying through tmux. With its default `set-clipboard external` tmux drops
 * an OSC 52 sequence written inside a pane, but `tmux load-buffer -w` (3.2
 * and later) sends the text on to the attached terminal itself. That command
 * does not look at `set-clipboard` and succeeds when nothing can be
 * delivered, so the option, an attached client and the client's `Ms`
 * capability are checked first.
 */

/** Runs `tmux` with these arguments; its output, or undefined when it failed. */
export type TmuxQuery = (args: string[]) => Promise<string | undefined>;

export interface TmuxTarget {
  /** `set-clipboard`: "on", "external" or "off". */
  setting: string;
  /** The client to copy to, when one is attached and can take a copy. */
  client?: string;
}

const FORMAT = "#{set-clipboard} #{session_attached} #{client_name}";
const HAS_MS = /^\s*\d+: Ms: \(string\) \S/m;

export async function tmuxTarget(
  pane: string | undefined,
  query: TmuxQuery,
): Promise<TmuxTarget | undefined> {
  const target = pane ? ["-t", pane] : [];
  const line = await query(["display-message", "-p", ...target, FORMAT]);
  const match = line?.trim().match(/^(\S+) (\d+) ?(.*)$/);
  if (!match) return undefined;
  const [, setting, attached, client] = match;
  // For a detached session tmux names a client of some other session
  if (setting === "off" || attached === "0" || !client) return { setting };
  const info = await query(["show-messages", "-T", "-t", client]);
  return info && HAS_MS.test(info) ? { setting, client } : { setting };
}

export const tmuxLoadArgs = (client: string) => [
  "load-buffer",
  "-w",
  "-t",
  client,
  "-",
];

export const queryTmux: TmuxQuery = (args) =>
  new Promise((resolve) => {
    try {
      const child = spawn("tmux", args, {
        env: shellChildEnv(),
        stdio: ["ignore", "pipe", "ignore"],
        timeout: 2_000,
      });
      let out = "";
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (d) => (out += d));
      child.on("error", () => resolve(undefined));
      child.on("close", (code) => resolve(code === 0 ? out : undefined));
    } catch {
      resolve(undefined);
    }
  });
