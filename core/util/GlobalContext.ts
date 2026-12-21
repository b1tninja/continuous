import fs from "node:fs";

import { ModelRole } from "@continuedev/config-yaml";
import {
  OAuthClientInformationFull,
  OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";

import { SiteIndexingConfig } from "..";
import {
  salvageSharedConfig,
  sharedConfigSchema,
  SharedConfigSchema,
} from "../config/sharedConfig";

import { writeFileAtomicSync } from "./atomicWrite";
import { sleepSync, withFileLockSync } from "./fileLock";
import { getGlobalContextFilePath } from "./paths";

/**
 * Stored for a role whose model the person set to None. A stored null only
 * means that nothing was picked, and the role takes its first model.
 */
export const NO_MODEL_SELECTED = "__none__";

export type GlobalContextModelSelections = Partial<
  Record<ModelRole, string | null>
>;

export type GlobalContextType = {
  indexingPaused: boolean;
  lastSelectedProfileForWorkspace: {
    [workspaceIdentifier: string]: string | null;
  };
  lastSelectedOrgIdForWorkspace: {
    [workspaceIdentifier: string]: string | null;
  };
  selectedModelsByProfileId: {
    [profileId: string]: GlobalContextModelSelections;
  };
  /** The user chose "Don't ask again" on the offer to move plaintext keys. */
  skipPlaintextKeyOffer?: boolean;
  /** Where the model setup flow last stored an API key. */
  preferredKeyStorage?: "secure" | "env";
  /** The CLI showed its one-time permissions line in the header. */
  cliFirstRunBannerShown?: boolean;
  /** Plan files the interactive start already offered to resume: path to modified time */
  cliPlanResumeOffered?: { [file: string]: number };
  cliSelectedModel?: string; // CLI-specific model selection for unauthenticated users

  /**
   * This is needed to handle the case where a JetBrains user has created
   * docs embeddings using one provider, and then updates to a new provider.
   *
   * For VS Code users, it is unnecessary since we use transformers.js by default.
   */
  hasDismissedConfigTsNoticeJetBrains: boolean;
  hasAlreadyCreatedAPromptFile: boolean;
  hasShownUnsupportedPlatformWarning: boolean;
  showConfigUpdateToast: boolean;
  isSupportedLanceDbCpuTargetForLinux: boolean;
  sharedConfig: SharedConfigSchema;
  failedDocs: SiteIndexingConfig[];
  shownDeprecatedProviderWarnings: { [providerTitle: string]: boolean };
  autoUpdateCli: boolean;
  mcpOauthStorage: {
    [serverUrl: string]: {
      clientInformation?: OAuthClientInformationFull;
      tokens?: OAuthTokens;
      codeVerifier?: string;
    };
  };
};

/** Parse attempts before a file that does not parse is called damaged. */
const PARSE_ATTEMPTS = 4;
const PARSE_RETRY_MS = 15;
/**
 * How long a change waits for another process's lock: longer than a dead
 * process's lock lasts (STALE_LOCK_MS), so that one is taken over first.
 */
const LOCK_WAIT_MS = 15_000;
/** Read failures Windows answers while another process replaces the file. */
const TRANSIENT_READ = new Set(["EPERM", "EBUSY", "EACCES"]);

type ReadResult =
  | { kind: "missing" }
  | { kind: "ok"; data: Record<string, unknown> }
  | { kind: "damaged"; raw: string };

/**
 * Reads and parses the file. A file that does not parse, or cannot be read
 * for a moment, is tried again a few times: a build older than this one
 * writes it in place, so another window can be in the middle of a write.
 */
function readGlobalContext(filepath: string): ReadResult {
  let raw = "";
  for (let attempt = 1; ; attempt++) {
    try {
      raw = fs.readFileSync(filepath, "utf-8");
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? "";
      if (code === "ENOENT") return { kind: "missing" };
      if (!TRANSIENT_READ.has(code) || attempt >= PARSE_ATTEMPTS) throw error;
      sleepSync(PARSE_RETRY_MS * attempt);
      continue;
    }
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return { kind: "ok", data: parsed };
      }
    } catch {
      // tried again below
    }
    if (attempt >= PARSE_ATTEMPTS) return { kind: "damaged", raw };
    sleepSync(PARSE_RETRY_MS * attempt);
  }
}

/**
 * Moves a damaged file aside as `globalContext.json.corrupt-<time>` and
 * answers where it is now. It is copied when it cannot be renamed (Windows:
 * open in another program), and left alone when neither works: it is never
 * deleted without a copy.
 */
function quarantine(filepath: string): string | undefined {
  let kept = `${filepath}.corrupt-${Date.now()}`;
  for (let n = 1; fs.existsSync(kept); n++) {
    kept = `${filepath}.corrupt-${Date.now()}-${n}`;
  }
  try {
    fs.renameSync(filepath, kept);
    return kept;
  } catch {
    try {
      fs.copyFileSync(filepath, kept, fs.constants.COPYFILE_EXCL);
      return kept;
    } catch {
      return undefined;
    }
  }
}

/** Security-sensitive values that can still be read from a damaged file. */
function salvage(raw: string): Partial<GlobalContextType> {
  const salvaged: Partial<GlobalContextType> = {};
  try {
    const match = raw.match(/"sharedConfig"\s*:\s*({[^}]*})/);
    if (match) {
      const salvagedSharedConfig = salvageSharedConfig(JSON.parse(match[1]));
      if (Object.keys(salvagedSharedConfig).length > 0) {
        salvaged.sharedConfig = salvagedSharedConfig;
      }
    }
  } catch {
    // nothing could be salvaged
  }
  return salvaged;
}

/**
 * A way to persist global state, in `index/globalContext.json`.
 *
 * Every window and the CLI share the file. A change is a read, a change of
 * one key and a write, done holding a lock file (`.lock` beside it) so that
 * two processes cannot each write back a copy without the other's key; the
 * write replaces the file in one step, so a reader never sees half of it.
 * A file that does not parse is moved aside to `.corrupt-<time>`, never
 * deleted, and the next change starts a new one.
 */
export class GlobalContext {
  private lockPath(filepath: string): string {
    return `${filepath}.lock`;
  }

  update<T extends keyof GlobalContextType>(
    key: T,
    value: GlobalContextType[T],
  ) {
    const filepath = getGlobalContextFilePath();
    withFileLockSync(
      this.lockPath(filepath),
      () => {
        const read = readGlobalContext(filepath);
        let data: Record<string, unknown> = {};
        if (read.kind === "ok") {
          data = read.data;
        } else if (read.kind === "damaged") {
          const kept = quarantine(filepath);
          console.warn(
            `Error updating global context, attempting to salvage security-sensitive values: the file is not valid JSON; ${kept ? `it was kept at ${kept}` : "it could not be moved aside and is replaced"}.`,
          );
          data = salvage(read.raw);
        }
        data[key] = value;
        writeFileAtomicSync(filepath, JSON.stringify(data, null, 2));
      },
      { what: "the global context file", waitMs: LOCK_WAIT_MS },
    );
  }

  get<T extends keyof GlobalContextType>(
    key: T,
  ): GlobalContextType[T] | undefined {
    const filepath = getGlobalContextFilePath();
    const read = readGlobalContext(filepath);
    if (read.kind === "ok") return read.data[key] as GlobalContextType[T];
    if (read.kind === "missing") return undefined;
    // Set aside holding the lock, and only if it is still damaged: a change
    // made meanwhile replaced it with a good file
    try {
      withFileLockSync(
        this.lockPath(filepath),
        () => {
          const again = readGlobalContext(filepath);
          if (again.kind !== "damaged") return;
          const kept = quarantine(filepath);
          console.warn(
            `Error parsing global context, the file is not valid JSON; ${kept ? `it was moved to ${kept} and a new one is started` : "it could not be moved aside and is left as it is"}.`,
          );
        },
        { what: "the global context file", waitMs: LOCK_WAIT_MS },
      );
    } catch (error) {
      console.warn(
        `Error parsing global context, the file is not valid JSON and was left as it is: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    return undefined;
  }

  getSharedConfig(): SharedConfigSchema {
    const sharedConfig = this.get("sharedConfig") ?? {};
    const result = sharedConfigSchema.safeParse(sharedConfig);
    if (result.success) {
      return result.data;
    } else {
      // in case of damaged shared config, repair it
      // Attempt to salvage any values that are security concerns
      console.error("Failed to load shared config, salvaging...", result.error);
      const salvagedConfig = salvageSharedConfig(sharedConfig);
      this.update("sharedConfig", salvagedConfig);
      return salvagedConfig;
    }
  }

  updateSharedConfig(
    newValues: Partial<SharedConfigSchema>,
  ): SharedConfigSchema {
    const currentSharedConfig = this.getSharedConfig();
    const updatedSharedConfig = { ...currentSharedConfig, ...newValues };
    this.update("sharedConfig", updatedSharedConfig);
    return updatedSharedConfig;
  }

  updateSelectedModel(
    profileId: string,
    role: ModelRole,
    title: string | null,
  ): GlobalContextModelSelections {
    const currentSelections = this.get("selectedModelsByProfileId") ?? {};
    const forProfile = currentSelections[profileId] ?? {};
    const newSelections = {
      ...forProfile,
      [role]: title ?? NO_MODEL_SELECTED,
    };

    this.update("selectedModelsByProfileId", {
      ...currentSelections,
      [profileId]: newSelections,
    });
    return newSelections;
  }

  /**
   * Carry a profile's selection and per-role model picks over to its new id
   * after a rename, or drop them (`newId` null) after it is deleted.
   */
  moveProfileState(oldId: string, newId: string | null): void {
    const selected = this.get("lastSelectedProfileForWorkspace") ?? {};
    const nextSelected = Object.fromEntries(
      Object.entries(selected).map(([ws, id]) => [
        ws,
        id === oldId ? newId : id,
      ]),
    );
    this.update("lastSelectedProfileForWorkspace", nextSelected);

    const models = this.get("selectedModelsByProfileId") ?? {};
    if (oldId in models) {
      const { [oldId]: picks, ...rest } = models;
      this.update(
        "selectedModelsByProfileId",
        newId ? { ...rest, [newId]: picks } : rest,
      );
    }
  }
}
