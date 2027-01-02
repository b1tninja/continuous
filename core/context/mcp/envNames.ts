/**
 * Reading and writing the variables of a local MCP server's environment. On
 * Windows `Path` and `PATH` are one variable. A plain object holds both, and
 * Node then starts the child with whichever sorts first, so every place that
 * builds that environment goes through these. Elsewhere names keep their case.
 */

type Env = Readonly<Record<string, string | undefined>>;

/** What identifies a variable: the same for every spelling on Windows. */
export function envNameKey(
  name: string,
  platform: NodeJS.Platform = process.platform,
): string {
  return platform === "win32" ? name.toLowerCase() : name;
}

/** The spellings under which `env` holds `name`. */
function spellings(
  env: Env,
  name: string,
  platform: NodeJS.Platform,
): string[] {
  if (platform !== "win32") return env[name] === undefined ? [] : [name];
  const wanted = envNameKey(name, platform);
  // Sorted, so the first is the one Node would give the child
  return Object.keys(env)
    .filter((k) => env[k] !== undefined && envNameKey(k, platform) === wanted)
    .sort();
}

/** The value of `name`; on Windows under any spelling. */
export function getEnvVar(
  env: Env,
  name: string,
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  const [key] = spellings(env, name, platform);
  return key === undefined ? undefined : env[key];
}

/**
 * Sets `name`, keeping this spelling. On Windows a name of another case is the
 * same variable, so it goes: the child never gets both.
 */
export function setEnvVar(
  env: Record<string, string | undefined>,
  name: string,
  value: string,
  platform: NodeJS.Platform = process.platform,
): void {
  if (platform === "win32") {
    for (const k of spellings(env, name, platform)) {
      if (k !== name) delete env[k];
    }
  }
  env[name] = value;
}

/** Removes `name`; on Windows under every spelling. */
export function deleteEnvVar(
  env: Record<string, string>,
  name: string,
  platform: NodeJS.Platform = process.platform,
): void {
  for (const k of spellings(env, name, platform)) delete env[k];
}

/** A copy of `base` with every variable of `over` set in it. */
export function mergeEnv(
  base: Record<string, string>,
  over: Record<string, string>,
  platform: NodeJS.Platform = process.platform,
): Record<string, string> {
  if (platform !== "win32") return { ...base, ...over };
  const replaced = new Set(
    Object.keys(over).map((k) => envNameKey(k, platform)),
  );
  return {
    ...Object.fromEntries(
      Object.entries(base).filter(
        ([k]) => !replaced.has(envNameKey(k, platform)),
      ),
    ),
    ...over,
  };
}

/**
 * The variables the MCP SDK adds under a server's own on Windows
 * (`DEFAULT_INHERITED_ENV_VARS`), with those its next major version adds.
 * Written out because the terminal agent's tests replace that module;
 * envNames.vitest.ts checks that the installed SDK's are all here.
 */
export const SDK_WINDOWS_ENV_NAMES: readonly string[] = [
  "COMSPEC",
  "PATHEXT",
  "PROGRAMDATA",
  "PROGRAMFILES(X86)",
  "PROGRAMW6432",
  "WINDIR",
  "APPDATA",
  "HOMEDRIVE",
  "HOMEPATH",
  "LOCALAPPDATA",
  "PATH",
  "PROCESSOR_ARCHITECTURE",
  "SYSTEMDRIVE",
  "SYSTEMROOT",
  "TEMP",
  "USERNAME",
  "USERPROFILE",
  "PROGRAMFILES",
];

/**
 * `env` as the SDK's transport should get it. The SDK lays it over its own
 * variables by exact name, so on Windows a `temp` of the server's would sit
 * beside the SDK's `TEMP` and lose. Spelled as the SDK spells it, it replaces
 * that one, as `TEMP` does.
 */
export function withSdkEnvNames(
  env: Record<string, string>,
  platform: NodeJS.Platform = process.platform,
): Record<string, string> {
  if (platform !== "win32") return env;
  const out = { ...env };
  for (const name of SDK_WINDOWS_ENV_NAMES) {
    const value = getEnvVar(out, name, platform);
    if (value !== undefined) setEnvVar(out, name, value, platform);
  }
  return out;
}
