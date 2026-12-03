import { SettingsEnv } from "../importClineMcp";

/*
  The contract for reading MCP servers out of another tool's settings.

  An adapter knows where a tool keeps its files and how to read them. It never
  touches the disk itself: the caller passes `exists` and `read`, so a test can
  hand it text, and so "the tool is not installed" is a plain answer and not an
  error. An adapter keeps no secret value in anything it returns except in the
  `entry` of a server, which stays in core (the preview is built without it).
*/

export type ImportScope = "user" | "project" | "local";

export interface AdapterEnv extends SettingsEnv {
  /** The workspace folder; project and local scope files are looked up here. */
  cwd?: string;
}

export interface ImportSourceFile {
  path: string;
  scope: ImportScope;
}

/** One server as another tool wrote it, in the shape `convertServer` reads. */
export interface NeutralServer {
  name: string;
  scope: ImportScope;
  sourcePath: string;
  /** Cline-shaped entry: command, args, env, url, headers, type, disabled. */
  entry: Record<string, unknown>;
  /** Variable names the entry reads; they became secret references. */
  references: string[];
  /** Why the server cannot be imported as it stands. Empty when it can. */
  attention: string[];
  /** Things dropped or not carried across, shown on the review screen. */
  notes: string[];
}

export interface AdapterFileResult {
  servers: NeutralServer[];
  /** A fixed sentence. Never the text of a parse error: it can quote the file. */
  error?: string;
}

export interface ImportAdapter {
  id: string;
  label: string;
  /** The date the tool's documentation was read; update it with the shape. */
  readOn: string;
  locate(env: AdapterEnv): ImportSourceFile[];
  parse(
    file: ImportSourceFile,
    text: string,
    env: AdapterEnv,
  ): AdapterFileResult;
}

export interface ImportIO {
  exists: (p: string) => boolean;
  read: (p: string) => string;
}

export type ToolScan =
  | { status: "not-found"; tool: string; label: string }
  | {
      status: "found";
      tool: string;
      label: string;
      servers: NeutralServer[];
      /** Same name in a lower scope: the higher scope's entry wins whole. */
      shadowed: { name: string; scope: ImportScope; by: ImportScope }[];
      errors: { path: string; message: string }[];
    };

const RANK: Record<ImportScope, number> = { local: 0, project: 1, user: 2 };

/** Read only the files that exist; nothing found is not an error. */
export function scanTool(
  adapter: ImportAdapter,
  env: AdapterEnv,
  io: ImportIO,
): ToolScan {
  const files = adapter.locate(env).filter((f) => io.exists(f.path));
  if (files.length === 0) {
    return { status: "not-found", tool: adapter.id, label: adapter.label };
  }
  const all: NeutralServer[] = [];
  const errors: { path: string; message: string }[] = [];
  for (const file of files) {
    let text: string;
    try {
      text = io.read(file.path);
    } catch {
      errors.push({ path: file.path, message: "Could not read the file" });
      continue;
    }
    const parsed = adapter.parse(file, text, env);
    if (parsed.error) errors.push({ path: file.path, message: parsed.error });
    all.push(...parsed.servers);
  }
  const { winners, shadowed } = applyPrecedence(all);
  return {
    status: "found",
    tool: adapter.id,
    label: adapter.label,
    servers: winners,
    shadowed,
    errors,
  };
}

/** Local beats project beats user; a name takes the whole entry, no merging. */
export function applyPrecedence(servers: NeutralServer[]) {
  const sorted = [...servers].sort((a, b) => RANK[a.scope] - RANK[b.scope]);
  const byName = new Map<string, NeutralServer>();
  const shadowed: { name: string; scope: ImportScope; by: ImportScope }[] = [];
  for (const s of sorted) {
    const key = s.name.trim().toLowerCase();
    const winner = byName.get(key);
    if (winner)
      shadowed.push({ name: s.name, scope: s.scope, by: winner.scope });
    else byName.set(key, s);
  }
  return { winners: [...byName.values()], shadowed };
}
