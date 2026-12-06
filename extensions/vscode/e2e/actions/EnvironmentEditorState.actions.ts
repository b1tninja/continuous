import * as fs from "node:fs";
import * as path from "node:path";

import { Key, VSBrowser, Workbench } from "vscode-extension-tester";

import { DEFAULT_TIMEOUT } from "../constants";
import { TestUtils } from "../TestUtils";
import type { LoggedRequest } from "./EnvironmentDisclosure.actions";
import { McpElicitationEnv, waitFor } from "./McpElicitation.actions";

/** The mock models of test-continue/config.json and test-continue-yaml/config.yaml. */
export const EDITOR_MODEL = "ENV EDITOR LLM";
export const COMMAND_MODEL = "ENV COMMAND LLM";
export const EDITOR_LOG = "env-editor-requests.jsonl";
export const COMMAND_LOG = "env-command-requests.jsonl";

export const EDITOR_BLOCK = '<context name="editor">';
export const COMMANDS_BLOCK = '<context name="commands">';

/**
 * The editor of the e2e window, driven the way a person does it: files
 * opened from the file system, an editor group split to the right, lines
 * selected with the keyboard.
 */
export class EnvironmentEditorStateActions {
  static logFile(name: string): string {
    return path.join(McpElicitationEnv.globalDir(), name);
  }

  static clearLog(name: string) {
    fs.rmSync(EnvironmentEditorStateActions.logFile(name), { force: true });
  }

  /** The chat requests in a log: the ones with tools (not the title request). */
  static requests(name: string): LoggedRequest[] {
    const file = EnvironmentEditorStateActions.logFile(name);
    if (!fs.existsSync(file)) return [];
    return fs
      .readFileSync(file, "utf8")
      .split("\n")
      .filter((l) => l.trim())
      .map((l) => JSON.parse(l) as LoggedRequest)
      .filter((r) => r.tools.length > 0);
  }

  static async waitForRequests(
    name: string,
    n: number,
  ): Promise<LoggedRequest[]> {
    return waitFor(
      () => {
        const all = EnvironmentEditorStateActions.requests(name);
        return all.length >= n ? all : undefined;
      },
      `${n} chat request(s) in ${name}`,
      DEFAULT_TIMEOUT.XL,
    );
  }

  /**
   * Opens a file in the active editor group and waits until it is the active
   * editor: the window title starts with its name (EditorView's active tab
   * is the first group's, not the focused one's, once the editor is split).
   */
  static async openFile(file: string) {
    const driver = VSBrowser.instance.driver;
    await driver.switchTo().defaultContent();
    await VSBrowser.instance.openResources(file);
    const title = path.basename(file);
    await TestUtils.waitForSuccess(async () => {
      const window = await driver.getTitle();
      if (!window.startsWith(`${title} - `)) {
        throw new Error(`the window title is "${window}"`);
      }
    }, DEFAULT_TIMEOUT.MD);
  }

  static async command(title: string) {
    await TestUtils.waitForSuccess(async () => {
      await VSBrowser.instance.driver.switchTo().defaultContent();
      await new Workbench().executeCommand(title);
    });
  }

  /**
   * Selects lines `start` to `end` of the active editor (1-based): the
   * cursor to the start of `start`, then Shift+Down and Shift+End. The
   * request the model receives says which lines were selected.
   */
  static async selectLines(start: number, end: number) {
    const driver = VSBrowser.instance.driver;
    // The keyboard into the active editor (the chat may have it), then Go to
    // Line: TextEditor.moveCursor looks for the first group's editor
    await EnvironmentEditorStateActions.command(
      "View: Focus Active Editor Group",
    );
    await driver
      .actions()
      .keyDown(TestUtils.osControlKey)
      .sendKeys("g")
      .keyUp(TestUtils.osControlKey)
      .perform();
    await TestUtils.waitForTimeout(500);
    await driver.actions().sendKeys(String(start), Key.ENTER).perform();
    await TestUtils.waitForTimeout(500);
    const keys: string[] = [];
    for (let i = start; i < end; i++) keys.push(Key.DOWN);
    keys.push(Key.END);
    await driver
      .actions()
      .keyDown(Key.SHIFT)
      .sendKeys(...keys)
      .keyUp(Key.SHIFT)
      .perform();
  }

  static async closeEditors() {
    // The palette command: EditorView.closeAllEditors clicks tabs, which a
    // split layout can leave not interactable
    await EnvironmentEditorStateActions.command("View: Close All Editors");
    await EnvironmentEditorStateActions.command(
      "View: Single Column Editor Layout",
    );
  }
}
