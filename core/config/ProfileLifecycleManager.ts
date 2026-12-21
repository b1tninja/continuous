import {
  ConfigResult,
  ConfigValidationError,
  FullSlug,
} from "@continuedev/config-yaml";

import {
  BrowserSerializedContinueConfig,
  ContinueConfig,
  IContextProvider,
  IDE,
} from "../index.js";

import { closeContextProviders } from "../context/closeProviders.js";
import { Logger } from "../util/Logger.js";
import { finalToBrowserConfig } from "./load.js";
import { IProfileLoader } from "./profile/IProfileLoader.js";

export interface ProfileDescription {
  fullSlug: FullSlug;
  title: string;
  id: string;
  iconUrl: string;
  errors: ConfigValidationError[] | undefined;
  uri: string;
  rawYaml?: string;
}

export const TOOL_CHECK_RELOAD_GRACE_MS = 2_000;

export class ProfileLifecycleManager {
  private savedConfigResult: ConfigResult<ContinueConfig> | undefined;
  private savedBrowserConfigResult?: ConfigResult<BrowserSerializedContinueConfig>;
  private pendingConfigPromise?: Promise<ConfigResult<ContinueConfig>>;
  /** Kept through a reload, for configForToolCheck; dropped by clearConfig */
  private lastConfigResult: ConfigResult<ContinueConfig> | undefined;
  private lastConfigGeneration = 0;
  private loadGeneration = 0;
  private toolCheckGraceMs = TOOL_CHECK_RELOAD_GRACE_MS;

  constructor(
    private readonly profileLoader: IProfileLoader,
    private readonly ide: IDE,
  ) {}

  get profileDescription(): ProfileDescription {
    return this.profileLoader.description;
  }

  clearConfig() {
    void closeContextProviders(
      this.savedConfigResult?.config?.contextProviders,
    );
    this.savedConfigResult = undefined;
    this.savedBrowserConfigResult = undefined;
    this.pendingConfigPromise = undefined;
    this.lastConfigResult = undefined;
    // A load still in flight belongs to the profile as it was
    this.loadGeneration += 1;
    this.lastConfigGeneration = this.loadGeneration;
  }

  // Clear saved config and reload
  async reloadConfig(
    additionalContextProviders: IContextProvider[] = [],
    options: { toolCheckGraceMs?: number } = {},
  ): Promise<ConfigResult<ContinueConfig>> {
    // How long a tool check waits for this reload before the earlier config
    // answers: none for a reload an MCP server's change started, which
    // changes no rule
    this.toolCheckGraceMs =
      options.toolCheckGraceMs ?? TOOL_CHECK_RELOAD_GRACE_MS;
    await closeContextProviders(
      this.savedConfigResult?.config?.contextProviders,
    );
    this.savedConfigResult = undefined;
    this.savedBrowserConfigResult = undefined;
    this.pendingConfigPromise = undefined;

    return this.loadConfig(additionalContextProviders, true);
  }

  async loadConfig(
    additionalContextProviders: IContextProvider[],
    forceReload: boolean = false,
  ): Promise<ConfigResult<ContinueConfig>> {
    // If we already have a config, return it
    if (!forceReload) {
      if (this.savedConfigResult) {
        return this.savedConfigResult;
      } else if (this.pendingConfigPromise) {
        return this.pendingConfigPromise;
      }
    }

    // Set pending config promise
    const generation = ++this.loadGeneration;
    const promise = new Promise<ConfigResult<ContinueConfig>>((resolve) => {
      void (async () => {
        let result: ConfigResult<ContinueConfig>;
        // This try catch is expected to catch high-level errors that aren't block-specific
        // Like invalid json, invalid yaml, file read errors, etc.
        // NOT block-specific loading errors
        try {
          result = await this.profileLoader.doLoadConfig();
        } catch (e) {
          Logger.error(e, {
            context: "profile_config_loading",
          });

          const message =
            e instanceof Error
              ? `${e.message}\n${e.stack ? e.stack : ""}`
              : "Error loading config";
          result = {
            errors: [
              {
                fatal: true,
                message,
              },
            ],
            config: undefined,
            configLoadInterrupted: true,
          };
        }

        if (result.config) {
          // Add registered context providers
          result.config.contextProviders = (
            result.config.contextProviders ?? []
          ).concat(additionalContextProviders);
        }

        resolve(result);
      })();
    });

    this.pendingConfigPromise = promise;

    // Wait for the config promise to resolve. A newer load started meanwhile
    // (reloads overlap when MCP servers change their tools one after another)
    // owns the saved result: an older one finishing last must not replace it.
    const result = await promise;
    if (generation === this.loadGeneration) {
      this.savedConfigResult = result;
      this.pendingConfigPromise = undefined;
    }
    if (result.config && generation >= this.lastConfigGeneration) {
      this.lastConfigResult = result;
      this.lastConfigGeneration = generation;
    }
    return result;
  }

  /**
   * The config a tool call is checked against (its rules, levels and tool
   * definitions). A reload in flight is waited for at most
   * TOOL_CHECK_RELOAD_GRACE_MS: a reload that ends by then (a rule saved a
   * moment ago) applies, and after that the config loaded before the reload
   * answers. A reload can take minutes (an MCP server that is slow to list
   * its prompts, a provider's model listing), and every check waited for all
   * of it. Only the first load, with nothing earlier to use, is waited for.
   */
  async configForToolCheck(
    additionalContextProviders: IContextProvider[],
    /**
     * For a model request: a reload that may change models or rules is
     * waited for in full, as before; only one an MCP server's change started
     * (no grace) is not
     */
    options: { onlySkipMcpReloads?: boolean } = {},
  ): Promise<{
    result: ConfigResult<ContinueConfig>;
    /** A reload was in flight and the earlier config answered */
    reloadPending: boolean;
  }> {
    if (this.savedConfigResult) {
      return { result: this.savedConfigResult, reloadPending: false };
    }
    const last = this.lastConfigResult;
    if (!last) {
      return {
        result: await this.loadConfig(additionalContextProviders),
        reloadPending: false,
      };
    }
    const pending = this.pendingConfigPromise;
    if (options.onlySkipMcpReloads && this.toolCheckGraceMs > 0) {
      return {
        result: await this.loadConfig(additionalContextProviders),
        reloadPending: false,
      };
    }
    // Between a reload's start and its load (closing the old context
    // providers) there is no promise yet: the earlier config answers
    if (!pending || this.toolCheckGraceMs <= 0) {
      return { result: last, reloadPending: true };
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const graceOver = new Promise<undefined>((resolve) => {
      timer = setTimeout(() => resolve(undefined), this.toolCheckGraceMs);
    });
    try {
      const reloaded = await Promise.race([pending, graceOver]);
      if (reloaded?.config) return { result: reloaded, reloadPending: false };
      // The reload failed (a broken config.yaml): the earlier rules stand
      return { result: last, reloadPending: true };
    } finally {
      clearTimeout(timer);
    }
  }

  async getSerializedConfig(
    additionalContextProviders: IContextProvider[],
  ): Promise<ConfigResult<BrowserSerializedContinueConfig>> {
    if (this.savedBrowserConfigResult) {
      return this.savedBrowserConfigResult;
    } else {
      const result = await this.loadConfig(additionalContextProviders);
      if (!result.config) {
        return {
          ...result,
          config: undefined,
        };
      }
      const serializedConfig = await finalToBrowserConfig(
        result.config,
        this.ide,
      );
      return {
        ...result,
        config: serializedConfig,
      };
    }
  }
}
