/**
 * A call to a tool that does not exist, on either surface. The result used to
 * be "Tool X not found" (the IDE wrapped it as "the arguments were invalid"),
 * with no list of the tools that do exist, so the next call was often the
 * same wrong name. Two things happen here instead:
 *
 * - A name the other surface uses for the same tool runs as that tool, when
 *   every argument sent has the same meaning there (`TOOL_NAME_PAIRS`).
 * - Any other name gets the list of the tools on offer.
 */

/** The most names a result lists; a session with many MCP tools has hundreds. */
export const MAX_LISTED_TOOLS = 40;

/** The most names a long list puts first because they are close to the wrong one. */
export const MAX_CLOSE_TOOLS = 10;

/**
 * The tool result for a name nothing answers to. `offered` is the names the
 * model was given for this request, in that order. A call that arrived with
 * no name at all gets `namelessToolCallResult` instead (keys from `args`, the
 * call's arguments as an object or as the JSON text): "There is no tool named
 * ." told the model nothing it could change. When more names are on offer
 * than the list holds, the ones closest to the wrong name come first.
 */
export function unknownToolResult(
  name: string,
  offered: readonly string[],
  args?: unknown,
): string {
  if (name.trim() === "") {
    return namelessToolCallResult(toolArgumentKeys(args));
  }
  const lead = `There is no tool named ${name}.`;
  const names = [...new Set(offered)];
  if (names.length === 0) {
    return `${lead} No tools are available in this turn.`;
  }
  const more = names.length - MAX_LISTED_TOOLS;
  if (more > 0) {
    const close = closestToolNames(name, names).slice(0, MAX_CLOSE_TOOLS);
    if (close.length > 0) {
      const rest = names
        .filter((n) => !close.includes(n))
        .slice(0, MAX_LISTED_TOOLS - close.length);
      return `${lead} The closest names are: ${close.join(", ")}. Other tools available: ${rest.join(", ")}, and ${more} more.`;
    }
  }
  const listed = names.slice(0, MAX_LISTED_TOOLS).join(", ");
  return more > 0
    ? `${lead} The tools available are: ${listed}, and ${more} more.`
    : `${lead} The tools available are: ${listed}.`;
}

/**
 * The result for a call that arrived without a tool name, so it could not be
 * run as anything. `argKeys` are the keys of the arguments it carried (never
 * their values, which can be long or private).
 */
export function namelessToolCallResult(argKeys: readonly string[]): string {
  if (argKeys.length === 0) {
    return "This tool call arrived without a tool name, and its arguments could not be read as an object, so nothing ran. Make a new call that sets the name of the tool you meant and gives that tool's arguments.";
  }
  return `This tool call arrived without a tool name, so nothing ran. It carried arguments with the keys ${argKeys.join(", ")}, which do not say which tool they are for. Send them again in a call that also sets the tool's name.`;
}

/** The top-level keys of a call's arguments, given as an object or as JSON text. */
export function toolArgumentKeys(args: unknown): string[] {
  let value = args;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return [];
    }
  }
  return value && typeof value === "object" && !Array.isArray(value)
    ? Object.keys(value)
    : [];
}

/** Lower case, without the separators names differ by (`read_file`, `readFile`). */
function foldToolName(name: string): string {
  return name.toLowerCase().replace(/[\s_\-.:/]+/g, "");
}

/** Levenshtein distance, stopping once it passes `limit`. */
function editDistance(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + cost);
      best = Math.min(best, row[j]);
    }
    if (best > limit) return limit + 1;
    prev = row;
  }
  return prev[b.length];
}

/**
 * The offered names close to `name`, closest first: the same name but for
 * case and separators, then one that starts with the other, then one that
 * contains the other, then a small spelling difference. Names that are not
 * close are left out; ties keep the order offered.
 */
export function closestToolNames(
  name: string,
  offered: readonly string[],
): string[] {
  const wanted = foldToolName(name);
  if (wanted.length === 0) return [];
  const limit = Math.floor(wanted.length / 4);
  const scored: { name: string; score: number; at: number }[] = [];
  offered.forEach((candidate, at) => {
    const folded = foldToolName(candidate);
    if (folded.length === 0) return;
    let score: number | undefined;
    if (folded === wanted) score = 0;
    else if (folded.startsWith(wanted) || wanted.startsWith(folded)) score = 1;
    else if (
      (folded.length >= 3 && wanted.includes(folded)) ||
      (wanted.length >= 3 && folded.includes(wanted))
    ) {
      score = 2;
    } else if (limit > 0) {
      const distance = editDistance(folded, wanted, limit);
      if (distance <= limit) score = 2 + distance;
    }
    if (score !== undefined) scored.push({ name: candidate, score, at });
  });
  return scored
    .sort((a, b) => a.score - b.score || a.at - b.at)
    .map((s) => s.name);
}

/**
 * One tool under its two names. `params` maps each CLI parameter to the IDE
 * parameter that means the same; a parameter only one side has is left out,
 * and a call that sends it is not treated as the other tool.
 */
export interface ToolNamePair {
  cli: string;
  ide: string;
  params: Readonly<Record<string, string>>;
}

/**
 * Pairs whose parameters map one to one. Not here, on purpose:
 * `Write`/`create_new_file` (Write replaces an existing file, create_new_file
 * refuses one and has `append`), `Edit`/`edit_existing_file` (old and new
 * text against a described change), `Diff`/`view_diff` (the CLI shows
 * unstaged changes of a path, the IDE the whole working diff).
 */
export const TOOL_NAME_PAIRS: readonly ToolNamePair[] = [
  // The same single path
  { cli: "Read", ide: "read_file", params: { filepath: "filepath" } },
  // The same command line and folder. `timeout` (CLI) and
  // `waitForCompletion` (IDE) have no counterpart
  {
    cli: "Bash",
    ide: "run_terminal_command",
    params: { command: "command", cwd: "cwd" },
  },
  // One directory, not recursive. `recursive` (IDE) has no counterpart
  { cli: "List", ide: "ls", params: { dirpath: "dirPath" } },
  // An exact-text replacement in one file
  {
    cli: "Edit",
    ide: "single_find_and_replace",
    params: {
      file_path: "filepath",
      old_string: "old_string",
      new_string: "new_string",
      replace_all: "replace_all",
    },
  },
  // The same list of replacements, with the same keys in each
  {
    cli: "MultiEdit",
    ide: "multi_edit",
    params: { file_path: "filepath", edits: "edits" },
  },
  // A ripgrep pattern over the workspace. `path` and `file_pattern` (CLI)
  // have no counterpart
  { cli: "Search", ide: "grep_search", params: { pattern: "query" } },
  { cli: "Fetch", ide: "fetch_url_content", params: { url: "url" } },
  { cli: "Skills", ide: "read_skill", params: { skill_name: "skillName" } },
  // The same schema on both sides
  {
    cli: "TaskList",
    ide: "task_list",
    params: { items: "items", reset: "reset" },
  },
];

/** A tool on offer, as much of it as an alias needs. */
export interface OfferedTool {
  name: string;
  /** The parameters its schema requires. */
  required?: readonly string[];
}

export interface ResolvedToolAlias {
  /** The offered tool the call runs as. */
  name: string;
  /** The arguments under that tool's parameter names. */
  args: Record<string, unknown>;
}

/**
 * The offered tool a call to an unknown name means, with its arguments
 * renamed, or undefined when the name is no alias here. Only for a name that
 * is not itself a tool. The call is not an alias when it sends an argument
 * the other tool has no parameter for, or lacks one that tool requires: the
 * model then gets the list instead of a call that runs with a different
 * meaning.
 */
export function resolveToolAlias(
  name: string,
  args: Record<string, unknown> | undefined,
  offered: readonly OfferedTool[],
): ResolvedToolAlias | undefined {
  for (const pair of TOOL_NAME_PAIRS) {
    const fromCli = pair.cli === name;
    if (!fromCli && pair.ide !== name) continue;
    const target = offered.find(
      (t) => t.name === (fromCli ? pair.ide : pair.cli),
    );
    if (!target) continue;
    const rename = new Map(
      Object.entries(pair.params).map(([cli, ide]) =>
        fromCli ? [cli, ide] : [ide, cli],
      ),
    );
    const mapped: Record<string, unknown> = {};
    let fits = true;
    for (const [key, value] of Object.entries(args ?? {})) {
      const to = rename.get(key);
      if (to === undefined) {
        fits = false;
        break;
      }
      mapped[to] = value;
    }
    if (!fits) continue;
    if ((target.required ?? []).some((p) => mapped[p] === undefined)) continue;
    return { name: target.name, args: mapped };
  }
  return undefined;
}
