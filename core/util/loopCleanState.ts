import type { LoopItemState, LoopState } from "../index.js";

/**
 * The clean-state note (plans/loop-reliability.md, gap 3): when an item ends
 * the host lists the files left uncommitted (`git status --porcelain`) and
 * records them on the item, so the next item's request and the item's row can
 * say so. It informs and never blocks, and it is off unless
 * LoopState.cleanState is on.
 */

/** The most paths recorded for one item. */
export const LOOP_DIRTY_LIMIT = 20;

const SIMPLE_ESCAPES: Record<string, number> = {
  n: 10,
  t: 9,
  r: 13,
  '"': 34,
  "\\": 92,
};

/** Unquotes a path git printed in C style (`"a b\t.txt"`, octal escapes). */
function unquoteGitPath(raw: string): string {
  if (!(raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"'))) {
    return raw;
  }
  const bytes: number[] = [];
  const body = raw.slice(1, -1);
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch !== "\\") {
      bytes.push(...new TextEncoder().encode(ch));
      continue;
    }
    const next = body[i + 1] ?? "";
    const octal = /^[0-7]{3}/.exec(body.slice(i + 1, i + 4));
    if (octal) {
      bytes.push(parseInt(octal[0], 8));
      i += 3;
    } else if (next in SIMPLE_ESCAPES) {
      bytes.push(SIMPLE_ESCAPES[next]);
      i += 1;
    } else {
      bytes.push(92);
    }
  }
  return new TextDecoder().decode(Uint8Array.from(bytes));
}

/**
 * The paths in `git status --porcelain` (version 1) output: the new name of a
 * rename, untracked files included, ignored ones never (git does not list
 * them). A malformed line is skipped. Order kept, duplicates dropped.
 */
export function parsePorcelainPaths(output: string): string[] {
  const seen = new Set<string>();
  const paths: string[] = [];
  for (const line of output.split(/\r?\n/)) {
    // "XY path": two status letters, a space, then the path
    if (line.length < 4 || line[2] !== " ") continue;
    let rest = line.slice(3);
    const arrow = rest.indexOf(" -> ");
    if (arrow >= 0 && /^[RC]/.test(line.slice(0, 2).trim())) {
      rest = rest.slice(arrow + 4);
    }
    const path = unquoteGitPath(rest.trim());
    if (path && !seen.has(path)) {
      seen.add(path);
      paths.push(path);
    }
  }
  return paths;
}

/**
 * The finished items whose uncommitted files have not been noted yet: done,
 * not skipped, run at least once (an item the plan already had done is not
 * this loop's), and no `dirty` field (an empty list means "noted, clean").
 * Empty when the note is off.
 */
export function itemsToNoteDirty(loop: LoopState): string[] {
  if (!loop.cleanState) return [];
  return loop.items
    .filter(
      (i) =>
        i.status === "done" &&
        !i.skipped &&
        i.attempts > 0 &&
        i.dirty === undefined,
    )
    .map((i) => i.id);
}

/** Records the uncommitted files an item left (capped; an empty list: clean). */
export function recordDirty(
  loop: LoopState,
  itemId: string,
  paths: string[],
): LoopState {
  const dirty = paths.slice(0, LOOP_DIRTY_LIMIT);
  return {
    ...loop,
    items: loop.items.map((i: LoopItemState): LoopItemState =>
      i.id === itemId ? { ...i, dirty } : i,
    ),
  };
}

/** Records `paths` on every item that is due (itemsToNoteDirty). */
export function recordDirtyForDue(loop: LoopState, paths: string[]): LoopState {
  return itemsToNoteDirty(loop).reduce(
    (next, id) => recordDirty(next, id, paths),
    loop,
  );
}

/** Turns the note on or off. Notes already recorded stay. */
export function setLoopCleanState(loop: LoopState, on: boolean): LoopState {
  const { cleanState: _old, ...rest } = loop;
  return on ? { ...rest, cleanState: true } : rest;
}

/** The plan block's line for a finished item's files, or undefined when clean. */
export function dirtyLine(
  state: LoopItemState | undefined,
  flat: (text: string) => string,
): string | undefined {
  if (state?.status !== "done" || state.skipped || !state.dirty?.length) {
    return undefined;
  }
  return `    left uncommitted: ${state.dirty.map(flat).join(", ")}`;
}
