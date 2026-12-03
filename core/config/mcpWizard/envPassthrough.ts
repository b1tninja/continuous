import fs from "node:fs";
import path from "node:path";

import type { ConfigYaml } from "@continuedev/config-yaml";
import * as YAML from "yaml";

import { DEFAULT_ENV_PASSTHROUGH } from "../../context/mcp/envDefaults";
import { editConfigYamlFile } from "../../util/paths";

import { parseProblem } from "./addMcpServer";

/*
  `mcpEnvPassthrough`, the person's own list of the variables their own local
  MCP servers are given, read and written for the MCP servers tab. Three
  states: not set (the built-in list), a list, and `[]` (none). Only names
  leave here, never a variable's value.
*/

/** A variable by name, and whether the editor has it. */
export interface McpEnvVariable {
  name: string;
  set: boolean;
}

export interface McpEnvPassthroughResponse {
  /** The config.yaml the list is read from and written to. */
  file: string;
  /** The person's list; `[]` passes none. `null`: not set. */
  own: McpEnvVariable[] | null;
  /** What is given while the list is not set. */
  builtIn: McpEnvVariable[];
  /** Why the file's list cannot be told. */
  problem?: string;
}

export interface McpEnvPassthroughSaveRequest {
  /** `null` removes the setting, so the built-in list is used again. */
  names: string[] | null;
}

export type McpEnvPassthroughSaveResponse =
  { ok: true; changed: boolean } | { ok: false; error: string };

type Env = Record<string, string | undefined>;

/** An entry written as NAME=value is shown without the value. */
const shownName = (entry: string) => entry.replace(/=[\s\S]*$/, "=…");

const variables = (names: readonly string[], env: Env): McpEnvVariable[] =>
  names.map((name) => ({
    name: shownName(name),
    set: env[name] !== undefined,
  }));

function readOwnList(file: string): { names?: string[]; problem?: string } {
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (e) {
    // No file yet: nothing is set
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return {};
    return { problem: `${path.basename(file)} cannot be read.` };
  }
  if (parseProblem(text)) {
    // The line, not the parser's message, which can quote the file
    const line = YAML.parseDocument(text.replace(/^﻿/, "")).errors[0]
      ?.linePos?.[0]?.line;
    return {
      problem: `${path.basename(file)} does not parse${line ? ` (line ${line})` : ""}. Fix the file first.`,
    };
  }
  let value: unknown;
  try {
    value = (
      YAML.parse(text.replace(/^﻿/, "")) as {
        mcpEnvPassthrough?: unknown;
      } | null
    )?.mcpEnvPassthrough;
  } catch {
    return {
      problem: `${path.basename(file)} does not parse. Fix the file first.`,
    };
  }
  if (value === undefined) return {};
  if (!Array.isArray(value)) {
    return {
      problem: `mcpEnvPassthrough in ${path.basename(file)} is not a list of names.`,
    };
  }
  return { names: value.map(String) };
}

/** The person's own list in that file, or undefined when none is set. */
export function readOwnEnvNames(file: string): string[] | undefined {
  return readOwnList(file).names;
}

/** The names in effect: the person's list, else the built-in one. */
export function standardEnvNames(file: string): readonly string[] {
  return readOwnList(file).names ?? DEFAULT_ENV_PASSTHROUGH;
}

export function readEnvPassthrough(
  file: string,
  env: Env = process.env,
): McpEnvPassthroughResponse {
  const { names, problem } = readOwnList(file);
  return {
    file,
    own: names ? variables(names, env) : null,
    builtIn: variables(DEFAULT_ENV_PASSTHROUGH, env),
    ...(problem ? { problem } : {}),
  };
}

export function writeEnvPassthrough(
  file: string,
  names: string[] | null,
): McpEnvPassthroughSaveResponse {
  let list: string[] | null = null;
  if (names !== null) {
    if (!Array.isArray(names)) {
      return { ok: false, error: "Not saved: that is not a list of names." };
    }
    list = [...new Set(names.map((n) => String(n).trim()).filter(Boolean))];
    const bad = list.find((n) => /[=\s,]/.test(n));
    if (bad !== undefined) {
      // What follows "=" may be a secret, so it is not repeated
      return {
        ok: false,
        error: `Not saved: "${shownName(bad)}" is not a variable name. Give names only, one per line, without values.`,
      };
    }
  }

  const base = path.basename(file);
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    // Without a file the setting is already not set
    if (list === null && !fs.existsSync(file)) {
      return { ok: true, changed: false };
    }
    return { ok: false, error: `Not saved: there is no ${base} at ${file}.` };
  }
  if (parseProblem(text)) {
    return {
      ok: false,
      error: `Not saved: ${base} does not parse. It was not changed.`,
    };
  }

  const edit = editConfigYamlFile(file, (config) => {
    const next = { ...config } as ConfigYaml & {
      mcpEnvPassthrough?: string[];
    };
    if (list === null) delete next.mcpEnvPassthrough;
    else next.mcpEnvPassthrough = list;
    return next;
  });
  return edit.ok
    ? { ok: true, changed: edit.changed }
    : { ok: false, error: edit.error };
}
