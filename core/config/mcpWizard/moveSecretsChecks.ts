import fs from "node:fs";

import {
  fillTemplateVariables,
  getTemplateVariables,
} from "@continuedev/config-yaml";
import * as YAML from "yaml";

import {
  readSecretFromEnvFile,
  removeSecretFromEnvFile,
} from "../../util/secretsFile";
import { withTimeout } from "../../util/withTimeout";
import { structurallyEqual } from "../../util/yamlEdit";
import { SECURE_STORAGE_TIMEOUT_MS } from "../secretStorage";

import type { AddMcpServerOptions } from "./addMcpServer";

/*
  MCPW22: checks around "Move to secrets" (moveToSecrets.ts). Nothing here
  returns or logs a value.
*/

export type SecretStore = NonNullable<AddMcpServerOptions["secrets"]>;

/**
 * Whether the edited file, with its references filled in the way the config
 * loader fills them, reads back as the original. The loader puts a secret's
 * value into the YAML text as it is (unrollAssistantFromContent), so a value
 * with ` #` or `: ` in it, or one that reads as a number, would come back
 * changed or stop the whole config from loading.
 */
export function rendersBack(
  original: string,
  edited: string,
  values: Record<string, string>,
): boolean {
  const parse = (t: string) => YAML.parse(t.replace(/^\uFEFF/, ""));
  try {
    const data = Object.fromEntries(
      Object.entries(values).map(([name, v]) => [`secrets.${name}`, v]),
    );
    return structurallyEqual(
      parse(fillTemplateVariables(edited, data)),
      parse(original),
    );
  } catch {
    return false;
  }
}

/** Every name a file's `${{ ... }}` references can resolve to. */
export function namesUsedIn(text: string): string[] {
  return getTemplateVariables(text).map((v) =>
    v
      .split("/")
      .pop()!
      .replace(/^(?:secrets|inputs)\./, ""),
  );
}

const timed = <T>(p: Promise<T>) =>
  withTimeout(p, SECURE_STORAGE_TIMEOUT_MS, "Secure storage");

/** What secure storage holds under `name`. Throws when it does not answer. */
export async function inSecureStore(
  store: SecretStore,
  name: string,
): Promise<string | undefined> {
  return (await timed(store.ide.readSecrets([name])))?.[name] || undefined;
}

/** What the store this move writes to holds under `name`. */
export async function storedValue(
  store: SecretStore,
  name: string,
): Promise<string | undefined> {
  return store.storage === "secure"
    ? inSecureStore(store, name)
    : readSecretFromEnvFile(store.continueDir, name);
}

/**
 * Take back the secrets a failed move stored. Only an entry that still holds
 * the value this move wrote is cleared, and none the config file refers to:
 * a write reported as failed may have reached the disk. Returns the names
 * that could not be cleared.
 */
export async function rollBack(
  store: SecretStore,
  written: { name: string; value: string }[],
  file: string,
): Promise<string[]> {
  if (!written.length) return [];
  let text = "";
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (e) {
    // Unreadable is not the same as gone: keep everything
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") {
      return written.map((w) => w.name);
    }
  }
  const used = new Set(namesUsedIn(text));
  const left: string[] = [];
  for (const { name, value } of written) {
    if (used.has(name)) {
      left.push(name);
      continue;
    }
    try {
      const now = await storedValue(store, name);
      if (now === undefined) continue;
      if (now !== value) {
        left.push(name);
        continue;
      }
      if (store.storage === "secure") {
        // IDE.writeSecrets has no delete; "" clears, as mcpOauthStore does
        await timed(store.ide.writeSecrets({ [name]: "" }));
      } else {
        removeSecretFromEnvFile(store.continueDir, name);
      }
      if (await storedValue(store, name)) left.push(name);
    } catch {
      left.push(name);
    }
  }
  return left;
}

/** The copy editConfigYamlFile keeps of a file in ~/.continuous before its first edit. */
const backupOf = (file: string) => `${file}.bak`;

export const hasBackup = (file: string) => fs.existsSync(backupOf(file));

const holdsAny = (text: string, values: string[], min: number) =>
  values.some((v) => v.length >= min && text.includes(v));

/**
 * After a move: a backup that this very edit made differs from the file only
 * by the credentials just moved out, so it is removed. Returns the path of an
 * older backup that still holds one of them.
 */
export function settleBackup(
  file: string,
  existedBefore: boolean,
  values: string[],
): string | undefined {
  const backup = backupOf(file);
  try {
    if (!fs.existsSync(backup)) return undefined;
    if (!existedBefore) {
      fs.rmSync(backup, { force: true });
      return undefined;
    }
    return holdsAny(fs.readFileSync(backup, "utf8"), values, 4)
      ? backup
      : undefined;
  } catch {
    return backup;
  }
}

/** Whether the rewritten file still holds a moved value somewhere else. */
export function residueIn(file: string, values: string[]): boolean {
  try {
    return holdsAny(fs.readFileSync(file, "utf8"), values, 8);
  } catch {
    return false;
  }
}
