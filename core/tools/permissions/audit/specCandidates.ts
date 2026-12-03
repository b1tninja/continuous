import { splitCommandParts } from "../command";
import { hasCommandSpec } from "../commandSpecs";
import { canonicalRuleName } from "../names";
import type { AuditCallRow } from "./reader";

/**
 * Which command specs are worth writing (ROADMAP P9): the programs the person
 * was asked about and answered, that `COMMAND_SPECS` has no entry for, ranked
 * by how often they came up. A program with no spec has no known effects, so
 * an `effect:` rule cannot see it; the most-answered ones are the ones whose
 * spec would remove the most asks.
 *
 * Local and text only: nothing is sent anywhere and nothing is written. A row
 * with a masked value is skipped, like the rule suggestions do, and a command
 * is counted once per program however many times it names it. Only the first
 * word of each part is read: the program a wrapper runs is not unwrapped here.
 */
export interface SpecCandidate {
  /** The program word, lower case, without directory or `.exe` */
  program: string;
  /** Times the person approved a call that ran it */
  allowed: number;
  /** Times the person refused one */
  denied: number;
  /** Up to three of the commands, as the trail holds them (masked) */
  examples: string[];
}

export interface SpecCandidateOptions {
  /** Answers needed before a program is listed; default 2 */
  minCount?: number;
  /** At most this many programs; default 20 */
  limit?: number;
}

const EXAMPLES = 3;

function programOf(part: string): string | undefined {
  const words = part.trim().split(/\s+/);
  // leading `NAME=value` assignments belong to the command, not to its name
  const word = words.find((w) => !/^[A-Za-z_]\w*=/.test(w));
  if (!word || word.startsWith("-") || /[=$`(){}<>|&;]/.test(word)) {
    return undefined;
  }
  return (word.split(/[\\/]/).pop() ?? word)
    .toLowerCase()
    .replace(/\.(exe|cmd|bat|ps1)$/, "");
}

function commandOf(row: AuditCallRow): string | undefined {
  if (
    row.decisions.some((d) => d.maskedKinds?.length) ||
    row.argsMasked.includes("«masked:")
  ) {
    return undefined;
  }
  try {
    const args = JSON.parse(row.argsMasked) as { command?: unknown };
    return typeof args?.command === "string" ? args.command.trim() : undefined;
  } catch {
    return undefined;
  }
}

/** Programs with no spec, most answered first; ties by name so the list is stable. */
export function rankSpecCandidates(
  rows: readonly AuditCallRow[],
  opts: SpecCandidateOptions = {},
): SpecCandidate[] {
  const minCount = opts.minCount ?? 2;
  const limit = opts.limit ?? 20;
  const byProgram = new Map<string, SpecCandidate>();
  for (const row of rows) {
    if (
      !row.asked ||
      row.by !== "person" ||
      (row.policy !== "allow" && row.policy !== "deny") ||
      canonicalRuleName(row.tool) !== "runTerminalCommand"
    ) {
      continue;
    }
    const command = commandOf(row);
    if (!command) continue;
    const programs = new Set<string>();
    for (const c of splitCommandParts(command)) {
      const program = programOf(c);
      if (program && !hasCommandSpec(program)) programs.add(program);
    }
    for (const program of programs) {
      const entry = byProgram.get(program) ?? {
        program,
        allowed: 0,
        denied: 0,
        examples: [],
      };
      if (row.policy === "allow") entry.allowed++;
      else entry.denied++;
      const shown = command.replace(/\s+/g, " ").slice(0, 120);
      if (entry.examples.length < EXAMPLES && !entry.examples.includes(shown)) {
        entry.examples.push(shown);
      }
      byProgram.set(program, entry);
    }
  }
  return [...byProgram.values()]
    .filter((c) => c.allowed + c.denied >= minCount)
    .sort(
      (a, b) =>
        b.allowed + b.denied - (a.allowed + a.denied) ||
        a.program.localeCompare(b.program),
    )
    .slice(0, limit);
}
