import { COMMAND_LIMITS } from "./commandLimits";
import {
  itemsSchema,
  keyIsPathBySchema,
  propertySchema,
} from "./mcpPathSchema";
import { fileToolTarget } from "./protectedCall";

/**
 * The paths a tool call names, for the confused-deputy rule (deputyCall.ts).
 *
 * - The built-in read, list and write tools: the path argument.
 * - `grep_search` with a `path` (the CLI's Search tool), and `file_glob_search`,
 *   whose pattern can begin with a path (`/etc/**`, `../../**`): the literal
 *   part before the first wildcard.
 * - An MCP tool: every string argument whose name says it is a path (`path`,
 *   `file_path`, `directory`, `uri`, `destination`...) and the strings in an
 *   array under such a name (at any nesting), and any string the tool's own JSON schema
 *   calls a path (`format: uri`, a path in its description). The tool's own
 *   `readonly` hint does not matter: a read is as much a leak as a write is
 *   a change. An argument with another name and no such schema evidence is
 *   not read.
 */

const GLOB_CHARS = /[*?[\]{}!()]/;

/** `/etc/**` is `/etc/`; `**` and `*.ts` have no literal part; `src/**` is `src/`. */
export function literalPrefix(pattern: string): string | undefined {
  const norm = pattern.trim().replace(/\\/g, "/");
  const segs = norm.split("/");
  const keep: string[] = [];
  for (const [i, seg] of segs.entries()) {
    if (i === segs.length - 1 || GLOB_CHARS.test(seg)) break;
    keep.push(seg);
  }
  const prefix = keep.join("/");
  if (prefix === "" && !norm.startsWith("/")) return undefined;
  return prefix === "" ? "/" : prefix;
}

const PATH_KEY =
  /(^|_|-)(path|paths|file|files|filepath|filepaths|filename|dir|dirs|dirpath|directory|folder|uri|src|source|dest|destination|target|cwd|root)$/i;

/** A URL that is not a file URI is not a path. */
function pathLike(value: string): boolean {
  if (!value.trim()) return false;
  return !/^[a-z][a-z0-9+.-]+:\/\//i.test(value) || /^file:/i.test(value);
}

/** What `mcpPaths` read, and what it had to leave unread. */
interface McpPaths {
  paths: string[];
  /** Set when part of the arguments was not examined: what, in words */
  unexamined?: string;
}

/**
 * The path arguments of an MCP call: a string under a path-like name or one
 * the tool's schema calls a path (mcpPathSchema.ts), and the strings of an
 * array under such a name, however deeply the arrays and objects are nested.
 *
 * Every value is visited. The only bounds are on total work
 * (`COMMAND_LIMITS.mcpArgNodes` values, `mcpArgPaths` different paths), and a
 * call past either is reported as `unexamined`, which deputyCall.ts treats as
 * it treats a path outside the workspace. Nothing is skipped without saying so.
 */
function mcpPaths(
  args: Record<string, unknown>,
  schema?: Record<string, unknown>,
): McpPaths {
  const paths = new Set<string>();
  let visited = 0;
  let unexamined: string | undefined;
  // [an object or array, its schema, whether its own strings are under a path name]
  const stack: [object, unknown, boolean][] = [[args, schema, false]];
  const visit = (v: unknown, node: unknown, named: boolean): boolean => {
    if (++visited > COMMAND_LIMITS.mcpArgNodes) {
      unexamined = `more than ${COMMAND_LIMITS.mcpArgNodes} values`;
      return false;
    }
    if (typeof v === "string") {
      if (!named || !pathLike(v) || paths.has(v)) return true;
      if (paths.size >= COMMAND_LIMITS.mcpArgPaths) {
        unexamined = `more than ${COMMAND_LIMITS.mcpArgPaths} different paths`;
        return false;
      }
      paths.add(v);
    } else if (v && typeof v === "object") {
      stack.push([v, node, named]);
    }
    return true;
  };
  while (stack.length > 0 && !unexamined) {
    const [value, node, named] = stack.pop()!;
    if (Array.isArray(value)) {
      // The strings of an array under a path name are paths, at any nesting.
      const items = itemsSchema(node);
      for (let i = 0; i < value.length; i++) {
        if (!visit(value[i], items, named)) break;
      }
      continue;
    }
    for (const key in value) {
      if (!Object.prototype.hasOwnProperty.call(value, key)) continue;
      const isPath = PATH_KEY.test(key) || keyIsPathBySchema(node, key);
      const v = (value as Record<string, unknown>)[key];
      if (!visit(v, propertySchema(node, key), isPath)) break;
    }
  }
  return { paths: [...paths], unexamined };
}

export interface DeputyTargets {
  paths: string[];
  /** One built-in file tool path: the tool's own resolution applies to it. */
  single: boolean;
  /** The tool names no path itself (read_currently_open_file). */
  fromResolved?: boolean;
  /**
   * Part of an MCP call's arguments was not examined, and this says what. It
   * may name any path, so the call is judged as one that leaves the workspace.
   */
  unexamined?: string;
}

export function deputyTargets(
  toolName: string,
  parsedArgs: Record<string, unknown>,
  isMcp: boolean,
  schema?: Record<string, unknown>,
): DeputyTargets | undefined {
  if (isMcp) return { ...mcpPaths(parsedArgs, schema), single: false };
  const target = fileToolTarget(toolName, parsedArgs);
  if (target) {
    return target.path
      ? { paths: [target.path], single: true }
      : { paths: [], single: true, fromResolved: true };
  }
  const str = (v: unknown) => (typeof v === "string" ? v : undefined);
  if (toolName === "grep_search") {
    const p = str(parsedArgs.path) ?? str(parsedArgs.dirPath);
    return p ? { paths: [p], single: true } : undefined;
  }
  if (toolName === "file_glob_search") {
    const prefix = str(parsedArgs.pattern)
      ? literalPrefix(str(parsedArgs.pattern)!)
      : undefined;
    return prefix ? { paths: [prefix], single: true } : undefined;
  }
  return undefined;
}
