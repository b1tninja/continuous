import * as fs from "node:fs";
import * as os from "node:os";
import * as nodePath from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { COMMAND_LIMITS } from "./commandLimits";
import { deputyTargets } from "./deputyTargets";
import { newLinkWalk, type LinkWalk } from "./linkWalk";

/**
 * Where a path a tool names really lands, for a caller that has no IDE to
 * resolve it (the CLI). Symlinks and junctions are followed; a file that does
 * not exist yet is judged by its nearest existing parent, so a new file under
 * a link that leaves the workspace is caught. Host file system, host path
 * rules: this is the one place the deputy rule touches the disk.
 */
export interface RealPath {
  uri: string;
  displayPath: string;
  isAbsolute: boolean;
  isWithinWorkspace: boolean;
}

/** Counts one look at the disk, or marks the walk `spent` when none is left. */
function canRead(walk: LinkWalk): boolean {
  if (walk.reads >= COMMAND_LIMITS.mcpArgDiskReads) walk.spent = true;
  else walk.reads++;
  return !walk.spent;
}

/**
 * A path with its links followed. A link whose target does not exist (a
 * dangling link) is followed to where the target would be, so a write through
 * it is judged where it would create the file; a missing file is judged by
 * its nearest existing parent. `hops` bounds a loop of links.
 *
 * `walk` remembers every path followed for one tool call, so a folder many
 * paths share is read once, and counts the looks at the disk. Past
 * `COMMAND_LIMITS.mcpArgDiskReads` it is `spent`: the answer is then not a
 * real path, and the caller must not use it.
 */
function real(p: string, walk: LinkWalk, hops = 0): string {
  /** The paths that did not resolve, from `p` up to the first that did */
  const missing: string[] = [];
  let at = p;
  for (;;) {
    const known = walk.seen.get(at);
    if (known !== undefined) {
      at = known;
      break;
    }
    const asked = at;
    if (!canRead(walk)) break;
    try {
      at = fs.realpathSync.native(asked);
      walk.seen.set(asked, at);
      break;
    } catch {
      // Missing, or a link to nothing: look at what it is, then at its parent.
    }
    if (hops < 16) {
      if (!canRead(walk)) break;
      try {
        if (fs.lstatSync(asked, { throwIfNoEntry: false })?.isSymbolicLink()) {
          const target = nodePath.resolve(
            real(nodePath.dirname(asked), walk, hops + 1),
            fs.readlinkSync(asked),
          );
          at = real(target, walk, hops + 1);
          if (!walk.spent) walk.seen.set(asked, at);
          break;
        }
      } catch {
        // Not a link, or not readable: fall back to the parent.
      }
    }
    const parent = nodePath.dirname(asked);
    if (parent === asked) break;
    missing.push(asked);
    at = parent;
  }
  for (let i = missing.length - 1; i >= 0; i--) {
    at = nodePath.join(at, nodePath.basename(missing[i]));
    if (!walk.spent) walk.seen.set(missing[i], at);
  }
  return at;
}

function inside(child: string, root: string): boolean {
  const rel = nodePath.relative(root, child);
  return rel === "" || (!rel.startsWith("..") && !nodePath.isAbsolute(rel));
}

export function resolveRealPath(
  raw: string,
  cwd: string,
  home: string = os.homedir(),
  otherRoots: readonly string[] = [],
  walk: LinkWalk = newLinkWalk(),
): RealPath | undefined {
  const text = raw.trim();
  if (!text) return undefined;
  let candidate = text;
  if (/^file:\/\//i.test(text)) {
    try {
      candidate = new URL(text).pathname;
      if (process.platform === "win32") candidate = candidate.slice(1);
      candidate = decodeURIComponent(candidate);
    } catch {
      return undefined;
    }
  } else if (text === "~" || /^~[\\/]/.test(text)) {
    candidate = nodePath.join(home, text.slice(1));
  }
  const abs = nodePath.resolve(cwd, candidate);
  const target = real(abs, walk);
  const roots = [cwd, ...otherRoots].map((r) =>
    real(nodePath.resolve(r), walk),
  );
  // Not followed to the end: there is no real path to give.
  if (walk.spent) return undefined;
  const fold = (s: string) =>
    process.platform === "win32" ? s.toLowerCase() : s;
  return {
    uri: pathToFileURL(target).href,
    displayPath: raw,
    isAbsolute: nodePath.isAbsolute(candidate),
    isWithinWorkspace: roots.some((r) => inside(fold(target), fold(r))),
  };
}

/**
 * `processedArgs` for a built-in file, list or search call: what the IDE's
 * `preprocessArgs` would put there. Undefined for a call that names no path.
 */
export function processedPathArgs(
  toolName: string,
  parsedArgs: Record<string, unknown>,
  cwd: string,
): { resolvedPath: RealPath } | undefined {
  const targets = deputyTargets(toolName, parsedArgs, false);
  if (!targets?.single || targets.paths.length !== 1) return undefined;
  const resolved = resolveRealPath(targets.paths[0], cwd);
  return resolved ? { resolvedPath: resolved } : undefined;
}

/**
 * The link-following resolver for MCP path arguments (deputyCall `resolvePath`),
 * for a host whose workspace folders are local paths. Undefined when there are
 * none, so a remote workspace is judged as written. `walk` is the caller's
 * record for one tool call: what it has read is not read again, and once it
 * has read `COMMAND_LIMITS.mcpArgDiskReads` times it is `spent` and no further
 * path is followed, which the caller must treat as a path it did not examine.
 */
export function localLinkResolver(
  workspaceDirs: readonly string[],
  home: string = os.homedir(),
):
  | ((
      raw: string,
      walk?: LinkWalk,
    ) => { path: string; withinWorkspace: boolean } | undefined)
  | undefined {
  const [first, ...rest] = workspaceDirs;
  if (!first) return undefined;
  return (raw, walk) => {
    const r = resolveRealPath(raw, first, home, rest, walk);
    return r
      ? { path: fileURLToPath(r.uri), withinWorkspace: r.isWithinWorkspace }
      : undefined;
  };
}
