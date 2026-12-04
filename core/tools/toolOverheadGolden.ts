import type { SetMeasurement } from "./toolOverhead";

/**
 * The tool-overhead budget (Track Z, Z6). A golden file records, for each
 * list a mode sends, the tokens of every tool and of the list; a test in the
 * IDE and one in the CLI compare the real lists with it. Pure: the file is
 * read and written by toolOverheadGoldenFile.ts.
 *
 * What fails:
 * - a tool whose tokens differ from the golden (a new tool, a removed tool,
 *   a longer or a shorter description): the change is reviewed by rewriting
 *   the golden with WRITE_GOLDEN=1;
 * - a tool above twice the median of the other tools in its list, unless the
 *   golden names it as an exception, with the reason;
 * - a list above its stated ceiling. The ceiling is set by hand and is not
 *   moved by WRITE_GOLDEN=1, so growing the list past it is a decision.
 */

export interface GoldenList {
  tokens: number;
  /** The most tokens this list may cost. Set by hand. */
  ceiling: number;
  tools: Record<string, number>;
}

export interface GoldenSection {
  /** Tool name to the reason it may exceed twice the median of the others. */
  relativeExceptions: Record<string, string>;
  /**
   * Tools whose description names the host (platform, architecture, shell), so
   * their token count differs a little between the machine that wrote the
   * golden and the one that checks it. Tool name to the tokens it may differ
   * by, and why. Set by hand; WRITE_GOLDEN=1 keeps it.
   */
  hostDependent?: Record<string, { tolerance: number; why: string }>;
  lists: Record<string, GoldenList>;
}

export type GoldenFile = Record<string, GoldenSection>;

export const RELATIVE_LIMIT = 2;

/** Rounds up to the next 250, the first ceiling a new list gets. */
export const roundUpCeiling = (tokens: number): number =>
  Math.ceil(tokens / 250) * 250;

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Tools above RELATIVE_LIMIT times the median of the others, name and tokens. */
export function overRelativeLimit(
  tools: Record<string, number>,
): { name: string; tokens: number; limit: number }[] {
  const names = Object.keys(tools);
  const out: { name: string; tokens: number; limit: number }[] = [];
  for (const name of names) {
    const others = names.filter((n) => n !== name).map((n) => tools[n]);
    const limit = RELATIVE_LIMIT * median(others);
    if (others.length && tools[name] > limit) {
      out.push({ name, tokens: tools[name], limit });
    }
  }
  return out;
}

const toolMap = (set: SetMeasurement): Record<string, number> =>
  Object.fromEntries(set.rows.map((r) => [r.name, r.tokens]));

/** The golden for these lists, keeping the hand-set parts of `previous`. */
export function snapshotSection(
  sets: SetMeasurement[],
  previous?: GoldenSection,
): GoldenSection {
  const lists: Record<string, GoldenList> = {};
  for (const set of sets) {
    lists[set.label] = {
      tokens: set.tokens,
      ceiling:
        previous?.lists[set.label]?.ceiling ?? roundUpCeiling(set.tokens),
      tools: toolMap(set),
    };
  }
  return {
    relativeExceptions:
      previous?.relativeExceptions ?? baselineExceptions(lists),
    ...(previous?.hostDependent && { hostDependent: previous.hostDependent }),
    lists,
  };
}

/**
 * The first golden of a section names the tools that are already over the
 * relative limit, so the check starts green; a tool that grows past it later
 * is not covered and fails.
 */
function baselineExceptions(
  lists: Record<string, GoldenList>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const list of Object.values(lists)) {
    for (const o of overRelativeLimit(list.tools)) {
      out[o.name] =
        "over twice the median of the others when the golden was first written";
    }
  }
  return Object.fromEntries(
    Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1)),
  );
}

/** Every way the measured lists break the golden, as sentences. Empty means they hold. */
export function checkSection(
  golden: GoldenSection | undefined,
  sets: SetMeasurement[],
): string[] {
  if (!golden) return ["no golden section: run with WRITE_GOLDEN=1"];
  const problems: string[] = [];
  for (const set of sets) {
    const want = golden.lists[set.label];
    if (!want) {
      problems.push(`${set.label}: list not in the golden`);
      continue;
    }
    const now = toolMap(set);
    for (const [name, tokens] of Object.entries(now)) {
      if (!(name in want.tools)) {
        problems.push(`${set.label}: new tool ${name} (${tokens} tokens)`);
      } else if (
        want.tools[name] !== tokens &&
        Math.abs(tokens - want.tools[name]) >
          (golden.hostDependent?.[name]?.tolerance ?? 0)
      ) {
        problems.push(
          `${set.label}: ${name} is ${tokens} tokens, the golden says ${want.tools[name]}`,
        );
      }
    }
    for (const name of Object.keys(want.tools)) {
      if (!(name in now)) problems.push(`${set.label}: ${name} is gone`);
    }
    if (set.tokens > want.ceiling) {
      problems.push(
        `${set.label}: the list is ${set.tokens} tokens, over its ceiling of ${want.ceiling}`,
      );
    }
    for (const o of overRelativeLimit(now)) {
      if (!(o.name in golden.relativeExceptions)) {
        problems.push(
          `${set.label}: ${o.name} is ${o.tokens} tokens, over twice the median of the others (${o.limit})`,
        );
      }
    }
  }
  for (const name of Object.keys(golden.relativeExceptions)) {
    const listed = sets.some((s) => s.rows.some((r) => r.name === name));
    if (!listed) problems.push(`relative exception ${name} names no tool`);
  }
  return problems;
}
