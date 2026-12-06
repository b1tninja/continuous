import * as fs from "node:fs";
import * as path from "node:path";

import {
  EditorView,
  Key,
  TextEditor,
  VSBrowser,
  Workbench,
} from "vscode-extension-tester";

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

  /** Opens a file in the active editor group and waits until it is active. */
  static async openFile(file: string) {
    await VSBrowser.instance.driver.switchTo().defaultContent();
    await VSBrowser.instance.openResources(file);
    const title = path.basename(file);
    await TestUtils.waitForSuccess(async () => {
      const active = await new EditorView().getActiveTab();
      const label = await active?.getTitle();
      if (label !== title) throw new Error(`active tab is ${label}`);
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
    await driver.switchTo().defaultContent();
    await TestUtils.waitForSuccess(async () => {
      const editor = new TextEditor();
      await editor.moveCursor(start, 1);
    }, DEFAULT_TIMEOUT.MD);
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
    await VSBrowser.instance.driver.switchTo().defaultContent();
    await new EditorView().closeAllEditors();
    await EnvironmentEditorStateActions.command(
      "View: Single Column Editor Layout",
    );
  }
}
