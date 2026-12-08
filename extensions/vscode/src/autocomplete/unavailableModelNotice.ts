import { ConfigHandler } from "core/config/ConfigHandler";
import {
  modelAvailability,
  ModelAvailabilityEvent,
} from "core/llm/modelAvailability";
import { GlobalContext } from "core/util/GlobalContext";
import * as vscode from "vscode";

import { setAutocompleteUnavailable } from "./statusBar";

const RETRY = "Retry now";
const CHOOSE = "Choose another model";
const NONE = "Use no autocomplete model";

/**
 * Says once per outage that the autocomplete model does not answer, with what
 * can be done about it, and marks the status bar until it answers again.
 */
export function registerUnavailableModelNotice(
  configHandler: ConfigHandler,
): vscode.Disposable {
  async function selectedModel() {
    const { config } = await configHandler.loadConfig();
    return config?.selectedModelByRole.autocomplete ?? undefined;
  }

  // From the model selected now: after a switch, the old one's outage is moot
  async function refreshStatusBar() {
    const model = await selectedModel();
    setAutocompleteUnavailable(
      model && modelAvailability.isUnavailable(model)
        ? (model.title ?? model.model)
        : undefined,
    );
  }

  async function notify({ target, reason }: ModelAvailabilityEvent) {
    const choice = await vscode.window.showWarningMessage(
      `Autocomplete model "${target.title ?? target.model}" is not responding, so Continuous will retry it less often. ${reason?.split("\n")[0] ?? ""}`,
      RETRY,
      CHOOSE,
      NONE,
    );
    if (choice === RETRY) {
      modelAvailability.retryNow(target);
      await vscode.commands.executeCommand(
        "editor.action.inlineSuggest.trigger",
      );
    } else if (choice === CHOOSE) {
      await vscode.commands.executeCommand(
        "continuous.navigateTo",
        "/config?tab=models",
      );
    } else if (choice === NONE) {
      const profileId = configHandler.currentProfile?.profileDescription.id;
      if (!profileId) return;
      new GlobalContext().updateSelectedModel(profileId, "autocomplete", null);
      await configHandler.reloadConfig(
        "Autocomplete model set to none (unavailable model notice)",
      );
    }
  }

  const unsubscribe = modelAvailability.subscribe((event) => {
    void refreshStatusBar();
    if (event.type === "unavailable" && event.first) {
      void notify(event);
    }
  });
  configHandler.onConfigUpdate(() => void refreshStatusBar());

  return new vscode.Disposable(unsubscribe);
}
