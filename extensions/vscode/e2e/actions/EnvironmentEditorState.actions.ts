import * as fs from "node:fs";
import * as path from "node:path";

import { By, Key, VSBrowser, Workbench } from "vscode-extension-tester";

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
   *
   * The keys do not always land the anchor on `start`, and the editor can
   * still move the selection after the status bar first shows "Ln `end`":
   * the test checks the request against `selectionShown` read once the
   * request is logged, not against the lines asked for.
   */
  static async selectLines(start: number, end: number) {
    const driver = VSBrowser.instance.driver;
    await driver.switchTo().defaultContent();
    // The keys go to the active group's editor, focused by a click on its
    // text: the chat may hold the keyboard, and sendKeys on the editor's
    // input does not take it back. TextEditor.moveCursor would type into the
    // first group's editor once the editor is split.
    const down: string[] = [];
    for (let i = 1; i < start; i++) down.push(Key.DOWN);
    const select: string[] = [];
    for (let i = start; i < end; i++) select.push(Key.DOWN);
    select.push(Key.END);
    await TestUtils.waitForSuccess(async () => {
      const lines = await driver.findElement(
        By.css(".editor-group-container.active .monaco-editor .view-lines"),
      );
      await lines.click();
      await driver
        .actions()
        .keyDown(TestUtils.osControlKey)
        .sendKeys(Key.HOME)
        .keyUp(TestUtils.osControlKey)
        .perform();
      if (down.length)
        await driver
          .actions()
          .sendKeys(...down)
          .perform();
      await driver
        .actions()
        .keyDown(Key.SHIFT)
        .sendKeys(...select)
        .keyUp(Key.SHIFT)
        .perform();
      const status = await EnvironmentEditorStateActions.selectionShown();
      if (!status.startsWith(`Ln ${end},`) || !status.includes("selected")) {
        throw new Error(`the selection is "${status}"`);
      }
    }, DEFAULT_TIMEOUT.MD);
  }

  /**
   * The status bar's selection item, as the editor last focused shows it
   * ("Ln 52, Col 26 (363 selected)"); it stays while the chat has the focus.
   */
  static async selectionShown(): Promise<string> {
    const driver = VSBrowser.instance.driver;
    await driver.switchTo().defaultContent();
    return driver.findElement(By.id("status.editor.selection")).getText();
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
