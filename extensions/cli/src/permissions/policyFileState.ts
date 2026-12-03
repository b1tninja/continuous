import type { PolicyLevels } from "core/tools/permissions/policy.js";
import type {
  PolicyFileSettings,
  PolicyFileUpdate,
} from "core/tools/permissions/settingsFile.js";

/**
 * What the settings file holds, kept apart from what is in force for this
 * run. A flag (`--policy idgaf`) sets levels and switches for the run only;
 * a later `/policy` writes the file, and it must write the file's own state
 * with the person's change on top, not the flag's overlay.
 */
export interface PolicyFileState {
  levels: PolicyLevels;
  extras: Omit<PolicyFileSettings, "levels">;
}

/** A change the person asked for: levels, and the switches a preset sets. */
export interface PolicyChange {
  levels: PolicyLevels;
  builtin?: PolicyFileSettings["builtin"];
}

/** The file's state after the person's change: only what the change names moves. */
export function withPolicyChange(
  file: PolicyFileState,
  change: PolicyChange,
): PolicyFileState {
  return {
    levels: { ...change.levels },
    extras: change.builtin
      ? { ...file.extras, builtin: change.builtin }
      : file.extras,
  };
}

/** What `savePolicyFile` writes for a state. `web` is always given, so a cleared Web level is cleared in the file. */
export function updateForState(state: PolicyFileState): PolicyFileUpdate {
  return {
    levels: { ...state.levels, web: state.levels.web },
    ...(state.extras.builtin ? { builtin: state.extras.builtin } : {}),
  };
}
