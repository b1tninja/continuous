import { isValidSecretName } from "../../util/unresolvedSecrets";

/*
  Other tools let a value read an environment variable. A variable is a name,
  not a value, so it becomes a `${{ secrets.NAME }}` reference and nothing is
  copied. Variables that name a folder are resolved when the file is a project
  file; anything else is reported and the server is not imported as it stands.
*/

export type VariableSyntax = "claude" | "cursor" | "opencode";

export interface VariableContext {
  home: string;
  /** Set for a project file; a user file has no workspace to resolve to. */
  workspace?: string;
  separator: string;
}

export interface Translated {
  value: string;
  references: string[];
  attention: string[];
  notes: string[];
}

const ref = (name: string) => `\${{ secrets.${name} }}`;

const PATTERNS: Record<VariableSyntax, RegExp> = {
  // ${VAR} and ${VAR:-default}; `${{` (our own reference) does not match
  claude: /\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g,
  // ${env:NAME}, ${userHome}, ${workspaceFolder}, ${pathSeparator}, ${/}
  cursor: /\$\{(env:[A-Za-z_][A-Za-z0-9_]*|[A-Za-z]+|\/)\}/g,
  // {env:VAR} and {file:path}
  opencode: /\{(env:[A-Za-z_][A-Za-z0-9_]*|file:[^}]*)\}/g,
};

export function translateVariables(
  input: string,
  syntax: VariableSyntax,
  ctx: VariableContext,
): Translated {
  const out: Translated = {
    value: input,
    references: [],
    attention: [],
    notes: [],
  };
  const useName = (name: string): string => {
    if (!isValidSecretName(name)) {
      out.attention.push(`${name} cannot be a secret name`);
      return name;
    }
    if (!out.references.includes(name)) out.references.push(name);
    return ref(name);
  };
  out.value = input.replace(
    PATTERNS[syntax],
    (whole: string, a: string, b?: string) => {
      if (syntax === "claude") {
        if (b !== undefined) {
          out.notes.push(`The default for ${a} was not carried across`);
        }
        return useName(a);
      }
      if (syntax === "opencode") {
        if (a.startsWith("env:")) return useName(a.slice(4));
        out.attention.push("A {file:...} value is not read from another file");
        return whole;
      }
      if (a.startsWith("env:")) return useName(a.slice(4));
      switch (a) {
        case "userHome":
          return ctx.home;
        case "pathSeparator":
        case "/":
          return ctx.separator;
        case "workspaceFolder":
          if (ctx.workspace) return ctx.workspace;
          out.attention.push("${workspaceFolder} has no folder in a user file");
          return whole;
        case "workspaceFolderBasename": {
          const base = ctx.workspace?.split(/[\\/]/).filter(Boolean).pop();
          if (base) return base;
          out.attention.push(
            "${workspaceFolderBasename} has no folder in a user file",
          );
          return whole;
        }
        default:
          out.attention.push(`\${${a}} has no equivalent here`);
          return whole;
      }
    },
  );
  return out;
}

/** Translate every string in an entry, in place on a copy. */
export function translateEntry(
  entry: Record<string, unknown>,
  syntax: VariableSyntax,
  ctx: VariableContext,
): {
  entry: Record<string, unknown>;
  references: string[];
  attention: string[];
  notes: string[];
} {
  const references: string[] = [];
  const attention: string[] = [];
  const notes: string[] = [];
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") {
      const t = translateVariables(v, syntax, ctx);
      for (const r of t.references) {
        if (!references.includes(r)) references.push(r);
      }
      attention.push(...t.attention);
      notes.push(...t.notes);
      return t.value;
    }
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") {
      return Object.fromEntries(
        Object.entries(v).map(([k, x]) => [k, walk(x)]),
      );
    }
    return v;
  };
  return {
    entry: walk(entry) as Record<string, unknown>,
    references,
    attention: [...new Set(attention)],
    notes: [...new Set(notes)],
  };
}
