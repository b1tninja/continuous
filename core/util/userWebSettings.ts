import type { ConfigYaml } from "@continuedev/config-yaml";
import { editConfigFile } from "./paths";
import { getWebConfig, type WebSettingSource } from "./webConfig";

/** What the settings page shows for `web.spotlight`. */
export interface WebSpotlightStatus {
  /** The value in force. */
  enabled: boolean;
  /** Where it came from; `default` when nothing sets it. */
  source: WebSettingSource;
}

export function getWebSpotlightStatus(): WebSpotlightStatus {
  const config = getWebConfig();
  return {
    enabled: config.spotlight,
    source: config.sources.spotlight ?? "default",
  };
}

/** Set `web.spotlight` in a config.yaml object. On is the default, so it removes the key. */
export function applyWebSpotlight(
  config: ConfigYaml,
  enabled: boolean,
): ConfigYaml {
  const web: Record<string, unknown> = { ...((config as any).web ?? {}) };
  if (enabled) delete web.spotlight;
  else web.spotlight = false;
  const next: Record<string, unknown> = { ...config };
  if (Object.keys(web).length) next.web = web;
  else delete next.web;
  return next as ConfigYaml;
}

/** Write to the person's main config.yaml, keeping comments. False when there is none. */
export function saveUserWebSpotlight(enabled: boolean): boolean {
  let saved = false;
  editConfigFile(
    (c) => c,
    (config) => {
      saved = true;
      return applyWebSpotlight(config, enabled);
    },
    "main",
  );
  return saved;
}
