import os from "os";

import { maskHome, sanitiseEnvValue } from "core/util/envDisclosure.js";

/**
 * What `continuous plan build` shows before the first run: every `check:` the
 * plan file carries. A check is a command the harness runs on this machine, and
 * a plan file can come from a clone, so the person sees each one first. In a
 * folder they have not trusted they must also type a word to go on (`--yes` is
 * the answer for scripts). Pure: the caller supplies the trust answer and I/O.
 */

/** The word a person types to run the checks of a plan in an untrusted folder. */
export const CHECK_CONFIRMATION_WORD = "run";

const LINE_MAX_CHARS = 200;

export interface PlanCheckLine {
  /** 1-based position of the to-do in the plan. */
  step: number;
  text: string;
  command: string;
}

interface CheckedItem {
  text?: unknown;
  check?: unknown;
}

/** The to-dos that carry a `check:`, in plan order. */
export function collectPlanChecks(
  items: readonly CheckedItem[],
): PlanCheckLine[] {
  const out: PlanCheckLine[] = [];
  items.forEach((item, i) => {
    const command = typeof item.check === "string" ? item.check.trim() : "";
    if (command) {
      out.push({ step: i + 1, text: String(item.text ?? ""), command });
    }
  });
  return out;
}

export interface MaskEnv {
  home: string;
  user?: string;
  platform: "win32" | "posix";
}

function currentMaskEnv(): MaskEnv {
  let user: string | undefined;
  try {
    user = os.userInfo().username;
  } catch {
    user = undefined;
  }
  return {
    home: os.homedir(),
    user,
    platform: process.platform === "win32" ? "win32" : "posix",
  };
}

/**
 * One line for a check: on a single line, the home folder as `~`, secrets
 * scanned out, hidden characters removed, cut at a length with a note.
 */
export function maskCheckCommand(
  command: string,
  env: MaskEnv = currentMaskEnv(),
): string {
  const masked = maskHome(command, env);
  return sanitiseEnvValue(masked, {
    maxChars: LINE_MAX_CHARS,
    singleLine: true,
    secrets: true,
  }).text;
}

/** The block printed before the run, one masked line per check. */
export function formatPlanChecks(
  checks: readonly PlanCheckLine[],
  env?: MaskEnv,
): string[] {
  if (!checks.length) return [];
  const noun = checks.length === 1 ? "check" : "checks";
  return [
    `This plan has ${checks.length} ${noun}. The harness runs each one on this machine when its to-do is marked completed:`,
    ...checks.map(
      (c) => `  step ${c.step}: ${maskCheckCommand(c.command, env)}`,
    ),
  ];
}

export type CheckGate =
  | { proceed: true }
  | { proceed: false; reason: "needs-confirmation" | "declined" };

/**
 * Whether the run may start. Nothing to ask without checks, or in a folder the
 * person has trusted. Otherwise `--yes`, or the typed word.
 */
export function decideCheckGate(input: {
  checks: number;
  trusted: boolean;
  yes: boolean;
  answer?: string;
}): CheckGate {
  if (input.checks === 0 || input.trusted || input.yes) {
    return { proceed: true };
  }
  if (input.answer === undefined) {
    return { proceed: false, reason: "needs-confirmation" };
  }
  return input.answer.trim().toLowerCase() === CHECK_CONFIRMATION_WORD
    ? { proceed: true }
    : { proceed: false, reason: "declined" };
}
