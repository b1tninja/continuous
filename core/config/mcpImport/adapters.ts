import { candidateSettingsPaths } from "../importClineMcp";

import {
  AdapterEnv,
  AdapterFileResult,
  ImportAdapter,
  ImportSourceFile,
  NeutralServer,
} from "./adapter";
import { translateEntry, VariableSyntax } from "./variables";

type Entry = Record<string, unknown>;

const NOT_JSON = "The file is not valid JSON";

function separator(env: AdapterEnv) {
  return env.platform === "win32" ? "\\" : "/";
}

function join(env: AdapterEnv, ...parts: string[]): string {
  const sep = separator(env);
  return parts
    .map((p, i) =>
      i === 0 ? p.replace(/[\\/]+$/, "") : p.replace(/^[\\/]+/, ""),
    )
    .join(sep);
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

/** Comments and trailing commas out of JSONC, leaving strings alone. */
export function stripJsonc(text: string): string {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
    } else if (c === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
    } else if (c === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end === -1 ? text.length : end + 2;
    } else {
      out += c;
      i++;
    }
  }
  return out.replace(/,(\s*[}\]])/g, "$1").replace(/^﻿/, "");
}

function parseJson(text: string, jsonc = false): unknown {
  try {
    return JSON.parse(jsonc ? stripJsonc(text) : text.replace(/^﻿/, ""));
  } catch {
    // The message of a parse error can quote the file; say a fixed sentence
    return undefined;
  }
}

function build(
  servers: unknown,
  file: ImportSourceFile,
  env: AdapterEnv,
  syntax: VariableSyntax,
  map: (name: string, e: Entry) => { entry: Entry; notes: string[] },
): NeutralServer[] {
  if (!isRecord(servers)) return [];
  const ctx = {
    home: env.home,
    workspace: file.scope === "user" ? undefined : env.cwd,
    separator: separator(env),
  };
  const out: NeutralServer[] = [];
  for (const [name, raw] of Object.entries(servers)) {
    if (!isRecord(raw)) {
      out.push({
        name,
        scope: file.scope,
        sourcePath: file.path,
        entry: {},
        references: [],
        attention: ["The entry is not an object"],
        notes: [],
      });
      continue;
    }
    const mapped = map(name, raw);
    const t = translateEntry(mapped.entry, syntax, ctx);
    out.push({
      name,
      scope: file.scope,
      sourcePath: file.path,
      entry: t.entry,
      references: t.references,
      attention: t.attention,
      notes: [...mapped.notes, ...t.notes],
    });
  }
  return out;
}

// ---------------------------------------------------------------------------

export const clineAdapter: ImportAdapter = {
  id: "cline",
  label: "Cline and Roo Code",
  readOn: "2026-11-04",
  locate: (env) =>
    candidateSettingsPaths(env).map((s) => ({ path: s.path, scope: "user" })),
  parse(file, text) {
    const json = parseJson(text) as Entry | undefined;
    if (!json || !isRecord(json)) return { servers: [], error: NOT_JSON };
    if (!isRecord(json.mcpServers)) return { servers: [] };
    // Cline files have no variable syntax: values stay as written
    return {
      servers: Object.entries(json.mcpServers).map(([name, e]) => ({
        name,
        scope: file.scope,
        sourcePath: file.path,
        entry: isRecord(e) ? e : {},
        references: [],
        attention: isRecord(e) ? [] : ["The entry is not an object"],
        notes: [],
      })),
    };
  },
};

// ---------------------------------------------------------------------------

const OAUTH_NOTE = "oauth sign-in settings were not carried across";

/**
 * Claude Code keeps servers in three places: `.mcp.json` in the project, and
 * `~/.claude.json`, top level (user) and under `projects.<folder>` (local).
 * From `~/.claude.json` only those two keys are read; the rest of that file
 * (account, history) is never kept.
 */
export const claudeCodeAdapter: ImportAdapter = {
  id: "claude-code",
  label: "Claude Code",
  readOn: "2026-11-05",
  locate(env) {
    const out: ImportSourceFile[] = [];
    const home = join(env, env.home, ".claude.json");
    out.push({ path: home, scope: "user" });
    if (env.cwd) {
      out.push({ path: home, scope: "local" });
      out.push({ path: join(env, env.cwd, ".mcp.json"), scope: "project" });
    }
    return out;
  },
  parse(file, text, env): AdapterFileResult {
    const json = parseJson(text) as Entry | undefined;
    if (!json || !isRecord(json)) return { servers: [], error: NOT_JSON };
    let servers: unknown = json.mcpServers;
    if (file.scope === "local") {
      const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");
      const projects = isRecord(json.projects) ? json.projects : {};
      const key = Object.keys(projects).find(
        (k) =>
          env.cwd !== undefined &&
          (env.platform === "win32"
            ? norm(k).toLowerCase() === norm(env.cwd).toLowerCase()
            : norm(k) === norm(env.cwd)),
      );
      const project = key ? projects[key] : undefined;
      servers = isRecord(project) ? project.mcpServers : undefined;
    }
    return {
      servers: build(servers, file, env, "claude", (_n, e) => {
        const entry = { ...e };
        const notes: string[] = [];
        if (isRecord(entry.oauth)) {
          delete entry.oauth;
          notes.push(`The ${OAUTH_NOTE}`);
        }
        return { entry, notes };
      }),
    };
  },
};

// ---------------------------------------------------------------------------

export const cursorAdapter: ImportAdapter = {
  id: "cursor",
  label: "Cursor",
  readOn: "2026-11-05",
  locate(env) {
    const out: ImportSourceFile[] = [
      { path: join(env, env.home, ".cursor", "mcp.json"), scope: "user" },
    ];
    if (env.cwd) {
      out.push({
        path: join(env, env.cwd, ".cursor", "mcp.json"),
        scope: "project",
      });
    }
    return out;
  },
  parse(file, text, env) {
    const json = parseJson(text, true) as Entry | undefined;
    if (!json || !isRecord(json)) return { servers: [], error: NOT_JSON };
    return {
      servers: build(json.mcpServers, file, env, "cursor", (_n, e) => {
        const entry = { ...e };
        const notes: string[] = [];
        if (typeof entry.envFile === "string") {
          delete entry.envFile;
          notes.push("The env file was not read; its values stay in that file");
        }
        if (isRecord(entry.auth)) {
          delete entry.auth;
          notes.push("The sign-in settings (auth) were not carried across");
        }
        return { entry, notes };
      }),
    };
  },
};

// ---------------------------------------------------------------------------

export const openCodeAdapter: ImportAdapter = {
  id: "opencode",
  label: "OpenCode",
  readOn: "2026-11-05",
  locate(env) {
    const out: ImportSourceFile[] = [];
    for (const f of ["opencode.json", "opencode.jsonc"]) {
      out.push({
        path: join(env, env.home, ".config", "opencode", f),
        scope: "user",
      });
      if (env.cwd) out.push({ path: join(env, env.cwd, f), scope: "project" });
    }
    return out;
  },
  parse(file, text, env) {
    const json = parseJson(text, true) as Entry | undefined;
    if (!json || !isRecord(json)) return { servers: [], error: NOT_JSON };
    return {
      servers: build(json.mcp, file, env, "opencode", (_n, e) => {
        const entry: Entry = {};
        const notes: string[] = [];
        if (e.enabled === false) entry.disabled = true;
        if (typeof e.timeout === "number") entry.timeout = e.timeout / 1000;
        if (e.type === "remote") {
          entry.url = e.url;
          if (e.headers) entry.headers = e.headers;
          notes.push("The file does not name the transport of a remote server");
        } else {
          // `command` is one array: the program, then its arguments
          const [command, ...args] = Array.isArray(e.command)
            ? (e.command as unknown[]).map(String)
            : [];
          entry.command = command;
          if (args.length) entry.args = args;
          if (e.environment) entry.env = e.environment;
          if (e.cwd) entry.cwd = e.cwd;
        }
        if (isRecord(e.oauth)) notes.push(`The ${OAUTH_NOTE}`);
        return { entry, notes };
      }),
    };
  },
};

export const IMPORT_ADAPTERS: ImportAdapter[] = [
  claudeCodeAdapter,
  cursorAdapter,
  openCodeAdapter,
  clineAdapter,
];
