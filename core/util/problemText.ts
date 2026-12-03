/**
 * One shape for what the person reads when something goes wrong (ROADMAP UJ11,
 * plans/research/user-journeys-and-recovery.md section 14.1): what happened,
 * what was kept or changed, what to do next, in that order, in plain words.
 * The sentences are data here, so a surface (the terminal's turn error, a
 * chip, the config error, the crash page) shows the same words, and one
 * snapshot test reads them all.
 *
 * Only actions that exist are named. When `continuous --safe`, `--no-hooks`,
 * `mcp login` and `doctor <section>` ship (UJ14, PL17, UJ21), their words are
 * added to the `next` of the sentences that need them, here and nowhere else.
 * Details (the provider's text, a stack, a rule id) are not in the sentence:
 * a surface puts them behind "Details" or `--verbose`.
 */

export interface Problem {
  /** One sentence, in the product's words. */
  happened: string;
  /** What was kept or changed, so the person knows whether anything was lost. */
  kept: string;
  /** One action first, by name. */
  next: string;
}

/** The three parts as one paragraph. */
export function problemText(problem: Problem): string {
  return [problem.happened, problem.kept, problem.next]
    .map((part) => part.trim())
    .filter(Boolean)
    .join(" ");
}

/** A line as one would read it: "line 12", or nothing when it is unknown. */
function atLine(line: number | undefined): string {
  return line === undefined ? "" : `line ${line}: `;
}

/** A message ends with one full stop, whatever it came with. */
function sentence(message: string): string {
  const text = message.trim().replace(/\s+/g, " ");
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

export const problems = {
  /** The config file did not load. */
  configNotLoaded: (
    file: string,
    line: number | undefined,
    message: string,
  ): Problem => ({
    happened: `${file} could not be loaded: ${atLine(line)}${sentence(message)}`,
    kept: "Nothing was changed.",
    next: "Fix that line and start again.",
  }),

  /** `permissions.yaml` is unreadable, so protection fails closed. */
  permissionsUnreadable: (
    file: string,
    line: number | undefined,
    message: string,
  ): Problem => ({
    happened: `${file} could not be read: ${atLine(line)}${sentence(message)}`,
    kept: "Until it is fixed, nothing is allowed without asking and your Never rules cannot be applied.",
    next: "Fix the file and start again.",
  }),

  /** A Lock refused the call. */
  refusedByLock: (call: string, reason: string): Problem => ({
    happened: `Not run: ${call}. A Lock stops this at every level: ${sentence(reason)}`,
    kept: "No setting changes a Lock.",
    next: "To see why, run: continuous permissions test",
  }),

  /** One of the person's Never rules refused the call. */
  refusedByNeverRule: (call: string, rule: string, file: string): Problem => ({
    happened: `Not run: ${call}. Your Never rule "${rule}" in ${file} stops it.`,
    kept: "The rule is unchanged.",
    next: "Remove or change the rule there to allow it.",
  }),

  /** A Protection (a safety switch) refused the call. */
  refusedByProtection: (call: string, id: string, reason: string): Problem => ({
    happened: `Not run: ${call}. The Protection "${id}" stops it: ${sentence(reason)}`,
    kept: "The Protection is still on.",
    next: "You can switch it off under Permissions, Protections.",
  }),

  /** A hook stopped the call. */
  stoppedByHook: (hook: string, file: string, exitCode: number): Problem => ({
    happened: `Stopped by your hook "${hook}" from ${file} (exit ${exitCode}).`,
    kept: "Hooks stop a call when they fail, so the call did not run.",
    next: "Fix the hook, then ask again.",
  }),

  /** The hooks file is malformed, so its hooks are not running. */
  hooksFileUnreadable: (
    file: string,
    line: number | undefined,
    count: number,
  ): Problem => ({
    happened: `${file} could not be read${line === undefined ? "" : ` (line ${line})`}, so its ${count} ${count === 1 ? "hook is" : "hooks are"} not running.`,
    kept: "Calls that those hooks would have checked are held.",
    next: "Fix the file and start again.",
  }),

  /** A save of the session failed. */
  sessionNotSaved: (path: string, reason: string): Problem => ({
    happened: `This session is not being saved: ${path}: ${sentence(reason)}`,
    kept: "The conversation continues in memory.",
    next: "Free some space or fix the folder's permissions, and it saves on the next message.",
  }),

  /** A session file did not parse on open. */
  sessionDamaged: (keptAt: string): Problem => ({
    happened: "This session's file is damaged and was not loaded.",
    kept: `It is kept at ${keptAt}.`,
    next: "Start a new session, or open the file to read it.",
  }),

  /** The provider answered 401. */
  keyNotAccepted: (provider: string, model: string): Problem => ({
    happened: `${provider} did not accept the key for ${model} (HTTP 401).`,
    kept: "Your message is kept.",
    next: "Enter the key again, or run: continuous test-connection",
  }),

  /** The provider kept answering 429 after the retries. */
  rateLimited: (provider: string, model: string, tries: number): Problem => ({
    happened: `${provider} is rate limiting ${model}. Tried ${tries} times.`,
    kept: "Your message is kept.",
    next: "Try again in a while, or pick another model with /model.",
  }),

  /** The provider has no such model. */
  modelNotFound: (provider: string, model: string): Problem => ({
    happened: `${provider} has no model named ${model}. It may be retired or misspelt.`,
    kept: "Your message is kept and your config is unchanged.",
    next: "Pick another model with /model.",
  }),

  /** The chat panel crashed. */
  panelStopped: (message: string): Problem => ({
    happened: `The chat panel stopped: ${sentence(message)}`,
    kept: "Your sessions are saved.",
    next: "Reload the panel, which keeps everything. Resetting the panel's stored state clears the open chat and input history; sessions and settings are kept.",
  }),
} as const;
