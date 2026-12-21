import { readdirSync } from "node:fs";
import { dirname } from "node:path";
import * as vscode from "vscode";
import { newerInstalledVersion } from "./newerInstalledVersion";

/** The least time between two looks at the extensions folder. */
const CHECK_EVERY_MS = 60_000;

/**
 * Tells the person when a newer version of this extension is installed than
 * the one this window runs: the window keeps the old code until it is
 * reloaded. Looked at when the window starts and whenever it gains focus (an
 * update is installed from another window, or the extensions view, and the
 * person comes back to this one). Each newer version is mentioned once per
 * window. Never reloads by itself: a reload ends a running turn.
 */
export function watchForNewerInstall(context: vscode.ExtensionContext): void {
  // A notice about updates must never be the reason the extension fails to
  // start (a host that lacks one of these, or a folder that cannot be read)
  try {
    watch(context);
  } catch (error) {
    console.debug("Could not watch for a newer installed version", error);
  }
}

function watch(context: vscode.ExtensionContext): void {
  // Not an installed extension (a test host, a development host): nothing to
  // compare with
  if (!context.extension || !context.extensionPath) return;
  const running = String(context.extension.packageJSON?.version ?? "");
  const folder = dirname(context.extensionPath);
  let lastLook = 0;
  const mentioned = new Set<string>();

  const look = () => {
    const now = Date.now();
    if (now - lastLook < CHECK_EVERY_MS) return;
    lastLook = now;
    let names: string[];
    try {
      names = readdirSync(folder);
    } catch {
      return;
    }
    const newer = newerInstalledVersion(running, names, context.extension.id);
    if (!newer || mentioned.has(newer)) return;
    mentioned.add(newer);
    void vscode.window
      .showInformationMessage(
        `Continuous ${newer} is installed, and this window still runs ${running}. Reload the window to use it.`,
        "Reload Window",
      )
      .then((choice) => {
        if (choice === "Reload Window") {
          void vscode.commands.executeCommand("workbench.action.reloadWindow");
        }
      });
  };

  look();
  context.subscriptions.push(
    vscode.window.onDidChangeWindowState((state) => {
      if (state.focused) look();
    }),
  );
}
