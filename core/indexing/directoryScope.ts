import { normalizedUriPathParts } from "../util/uri";
import { directoryFilter } from "./directoryFilter";

const URI_START = /^[a-zA-Z][a-zA-Z0-9+.-]+:\/\/([^/]*)/;
/** Segments that make the number of slashes differ from the folder depth. */
const IRREGULAR = /\\|%2f|%5c|%2e|\/\.\.?(\/|$)|\/\/|[?#]/i;

export interface SqlCondition {
  sql: string;
  params: string[];
}

/** Where in `path` the folder `depth` segments below the root ends, or -1. */
function cutAtDepth(path: string, start: number, depth: number): number {
  let at = start;
  for (let i = 0; i < depth; i++) {
    if (path[at] !== "/" || at + 1 >= path.length) return -1;
    const next = path.indexOf("/", at + 1);
    at = next === -1 ? path.length : next;
  }
  return at;
}

/**
 * The literal spellings under which `directory` occurs in `paths`. One folder
 * can be stored in more than one spelling (`file:///c%3A/x` by the editor,
 * `file:///C:/x` by another caller), and SQL compares text.
 */
export function storedSpellings(directory: string, paths: string[]): string[] {
  const inside = directoryFilter(directory);
  const found = new Set<string>();
  const checked = new Set<string>();

  let depth = -1;
  let parts: string[] = [];
  if (URI_START.test(directory)) {
    try {
      parts = normalizedUriPathParts(directory);
      depth = parts.length;
    } catch {
      depth = -1;
    }
  }

  const lastPart = depth > 0 ? parts[depth - 1].toLowerCase() : undefined;

  const consider = (prefix: string) => {
    if (checked.has(prefix)) return;
    checked.add(prefix);
    // Most folders differ in their own name: skip those without a full parse
    const slash = prefix.lastIndexOf("/");
    if (lastPart !== undefined && slash > 0 && prefix[slash - 1] !== "/") {
      let name = prefix.slice(slash + 1);
      try {
        name = decodeURIComponent(name);
      } catch {
        // Kept as written, as normalizedUriPathParts does
      }
      if (name.toLowerCase() !== lastPart) return;
    }
    // `prefix` has the directory's depth, so lying inside means being it
    if (inside(prefix)) found.add(prefix);
  };

  for (const path of paths) {
    const start = URI_START.exec(path);
    const rest = start ? path.slice(start[0].length) : "";
    if (depth < 0 || !start || IRREGULAR.test(rest)) {
      // Unusual shape: try each ancestor, outermost first
      for (let at = path.indexOf("/"); ; at = path.indexOf("/", at + 1)) {
        const prefix = at === -1 ? path : path.slice(0, at);
        if (prefix && inside(prefix)) {
          found.add(prefix);
          break;
        }
        if (at === -1) break;
      }
      continue;
    }
    // A host in a file URI (a network share) counts as the first segment
    const host = start[1].toLowerCase();
    const hostCounts =
      path.toLowerCase().startsWith("file:") &&
      host !== "" &&
      host !== "localhost";
    const below = hostCounts ? depth - 1 : depth;
    if (below < 0) continue;
    const at = cutAtDepth(path, start[0].length, below);
    if (at !== -1) consider(path.slice(0, at));
  }
  return [...found];
}

/**
 * `column` is one of `spellings` or lies below one. A half-open range on the
 * text, which is what SQLite turns a prefix LIKE into: "/" is followed by "0"
 * in byte order, so nothing needs escaping and case is compared exactly.
 */
export function belowAnyCondition(
  column: string,
  spellings: string[],
): SqlCondition {
  if (spellings.length === 0) return { sql: "0", params: [] };
  const one = `(${column} = ? OR (${column} >= ? AND ${column} < ?))`;
  return {
    sql: `(${spellings.map(() => one).join(" OR ")})`,
    params: spellings.flatMap((s) => [s, `${s}/`, `${s}0`]),
  };
}
