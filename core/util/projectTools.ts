/**
 * The project's package managers and runtimes, read from the names of the
 * files in the workspace root. A pure function: no file is opened and no
 * process is started. The output is drawn only from the fixed vocabulary
 * below, so no text from the repository reaches the prompt (ENV39).
 */

export interface ProjectTool {
  /** The package or build manager, as the person would name it. */
  manager: string;
  /** The language runtime the manager belongs to. */
  runtime: string;
}

interface Rule {
  tool: ProjectTool;
  /** Exact file names (case-sensitive) that mark the tool. */
  names?: readonly string[];
  /** Lower-cased file name suffixes that mark the tool. */
  suffixes?: readonly string[];
  /** Lower-cased file name prefixes that mark the tool. */
  prefixes?: readonly string[];
}

// Order is the order they are listed in.
const RULES: readonly Rule[] = [
  { tool: { manager: "pnpm", runtime: "Node.js" }, names: ["pnpm-lock.yaml"] },
  { tool: { manager: "yarn", runtime: "Node.js" }, names: ["yarn.lock"] },
  {
    tool: { manager: "bun", runtime: "Bun" },
    names: ["bun.lock", "bun.lockb"],
  },
  {
    tool: { manager: "npm", runtime: "Node.js" },
    names: ["package-lock.json", "npm-shrinkwrap.json"],
  },
  { tool: { manager: "uv", runtime: "Python" }, names: ["uv.lock"] },
  { tool: { manager: "Poetry", runtime: "Python" }, names: ["poetry.lock"] },
  { tool: { manager: "PDM", runtime: "Python" }, names: ["pdm.lock"] },
  { tool: { manager: "Pipenv", runtime: "Python" }, names: ["Pipfile.lock"] },
  { tool: { manager: "Cargo", runtime: "Rust" }, names: ["Cargo.lock"] },
  { tool: { manager: "Go modules", runtime: "Go" }, names: ["go.mod"] },
  {
    tool: { manager: "dotnet", runtime: ".NET" },
    suffixes: [".csproj", ".fsproj", ".sln"],
  },
  { tool: { manager: "Maven", runtime: "Java" }, names: ["pom.xml"] },
  { tool: { manager: "Gradle", runtime: "Java" }, prefixes: ["build.gradle"] },
  { tool: { manager: "Bundler", runtime: "Ruby" }, names: ["Gemfile.lock"] },
  { tool: { manager: "Composer", runtime: "PHP" }, names: ["composer.lock"] },
];

/** Most tools named; a root with more is a polyglot mix the line should not list. */
export const MAX_PROJECT_TOOLS = 4;

function matches(rule: Rule, name: string): boolean {
  if (rule.names?.includes(name)) return true;
  const lower = name.toLowerCase();
  if (rule.suffixes?.some((s) => lower.endsWith(s))) return true;
  return rule.prefixes?.some((p) => lower.startsWith(p)) === true;
}

/** The tools the root's file names point to, each at most once, in a fixed order. */
export function projectToolsOf(
  rootFileNames: readonly string[],
): ProjectTool[] {
  const found: ProjectTool[] = [];
  for (const rule of RULES) {
    if (rootFileNames.some((name) => matches(rule, name))) {
      found.push(rule.tool);
    }
  }
  return found.slice(0, MAX_PROJECT_TOOLS);
}

/** `Project tools (from files in the workspace root): pnpm (Node.js), uv (Python)`, or `undefined` when none is found. */
export function projectToolsLine(
  rootFileNames: readonly string[],
): string | undefined {
  const tools = projectToolsOf(rootFileNames);
  if (tools.length === 0) return undefined;
  const text = tools.map((t) => `${t.manager} (${t.runtime})`).join(", ");
  return `Project tools (from files in the workspace root): ${text}`;
}
