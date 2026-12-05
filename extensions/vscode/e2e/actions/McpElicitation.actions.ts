import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { Key, VSBrowser, WebView, Workbench } from "vscode-extension-tester";
import * as YAML from "yaml";

import { DEFAULT_TIMEOUT } from "../constants";
import {
  ModernServer,
  startModernServer,
} from "../fixtures/mcpElicitation/modernServer";
import { GUISelectors } from "../selectors/GUI.selectors";
import { McpElicitationSelectors } from "../selectors/McpElicitation.selectors";
import { TestUtils } from "../TestUtils";
import { GUIActions } from "./GUI.actions";

export const LEGACY_SERVER = "elicit-legacy";
export const MODERN_SERVER = "elicit-modern";

/** One line the stdio server wrote about what it did and received. */
export interface StdioEvent {
  at: number;
  type: string;
  [key: string]: any;
}

/**
 * The two MCP servers of the test, configured the way a person does it: a
 * file in the global `mcpServers` folder, and both named `trusted` in their
 * own permissions.yaml so their new tools are offered without the approval
 * step (TR24). Everything written is put back by `teardown`.
 */
export class McpElicitationEnv {
  private constructor(
    public readonly modern: ModernServer,
    public readonly eventsFile: string,
    private readonly written: string[],
    private readonly permissionsFile: string,
    private readonly permissionsBefore: string | undefined,
  ) {}

  static globalDir(): string {
    return path.resolve(process.cwd(), TestUtils.CONTINUE_GLOBAL_DIR);
  }

  /** Writes the configuration and makes the extension reload it. */
  static async setup(): Promise<McpElicitationEnv> {
    const globalDir = McpElicitationEnv.globalDir();
    const modern = await startModernServer();
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-elicit-e2e-"));
    const eventsFile = path.join(scratch, "stdio-events.jsonl");
    const serverScript = path.resolve(
      __dirname,
      "../../fixtures/mcpElicitation/stdioServer.cjs",
    );
    if (!fs.existsSync(serverScript)) {
      throw new Error(`The stdio server is missing: ${serverScript}`);
    }

    const mcpDir = path.join(globalDir, "mcpServers");
    fs.mkdirSync(mcpDir, { recursive: true });
    const mcpFile = path.join(mcpDir, "elicit-e2e.json");
    fs.writeFileSync(
      mcpFile,
      JSON.stringify(
        {
          mcpServers: {
            [LEGACY_SERVER]: {
              command: process.execPath,
              args: [serverScript, eventsFile],
            },
            [MODERN_SERVER]: { type: "http", url: modern.url },
          },
        },
        null,
        2,
      ),
    );

    const permissionsFile = path.join(globalDir, "permissions.yaml");
    const permissionsBefore = fs.existsSync(permissionsFile)
      ? fs.readFileSync(permissionsFile, "utf8")
      : undefined;
    const doc = YAML.parseDocument(permissionsBefore ?? "");
    if (!YAML.isMap(doc.contents)) doc.contents = doc.createNode({}) as any;
    doc.setIn(["mcpServers", LEGACY_SERVER], "trusted");
    doc.setIn(["mcpServers", MODERN_SERVER], "trusted");
    fs.writeFileSync(permissionsFile, doc.toString());

    const env = new McpElicitationEnv(
      modern,
      eventsFile,
      [mcpFile],
      permissionsFile,
      permissionsBefore,
    );
    McpElicitationEnv.reloadConfig();
    return env;
  }

  /**
   * The global mcpServers folder is not watched: touching the config file
   * (which is) makes the extension reload, and the reload reconnects MCP.
   */
  static reloadConfig() {
    const globalDir = McpElicitationEnv.globalDir();
    for (const name of ["config.yaml", "config.json"]) {
      const file = path.join(globalDir, name);
      if (fs.existsSync(file)) {
        const now = new Date();
        fs.utimesSync(file, now, now);
        return;
      }
    }
    throw new Error(`No config file in ${globalDir}`);
  }

  async teardown() {
    for (const file of this.written) fs.rmSync(file, { force: true });
    if (this.permissionsBefore === undefined) {
      fs.rmSync(this.permissionsFile, { force: true });
    } else {
      fs.writeFileSync(this.permissionsFile, this.permissionsBefore);
    }
    McpElicitationEnv.reloadConfig();
    await this.modern.close();
  }

  events(): StdioEvent[] {
    if (!fs.existsSync(this.eventsFile)) return [];
    return fs
      .readFileSync(this.eventsFile, "utf8")
      .split("\n")
      .filter((line) => line.trim())
      .map((line) => JSON.parse(line) as StdioEvent);
  }

  /** Waits for the stdio server's event that matches, and returns it. */
  async waitForEvent(
    match: (e: StdioEvent) => boolean,
    what: string,
    timeout: number = DEFAULT_TIMEOUT.XL,
  ): Promise<StdioEvent> {
    return waitFor(
      () => this.events().find(match),
      `the stdio server: ${what}`,
      timeout,
    );
  }

  modernCalls() {
    return this.modern.requests.filter((r) => r.method === "tools/call");
  }

  /** What both servers saw, for a failed test's log. */
  describe(): string {
    return [
      `stdio server events (${this.eventsFile}):`,
      ...this.events().map((e) => `  ${JSON.stringify(e)}`),
      `HTTP server requests (${this.modern.url}):`,
      ...this.modern.requests.map(
        (r) => `  ${r.method} ${JSON.stringify(r.params)}`,
      ),
    ].join("\n");
  }
}

/** Polls `probe` until it returns something, or fails saying what never came. */
export async function waitFor<T>(
  probe: () => T | undefined | Promise<T | undefined>,
  what: string,
  timeout: number,
  interval = 250,
): Promise<T> {
  const end = Date.now() + timeout;
  for (;;) {
    const value = await probe();
    if (value !== undefined && value !== null && (value as any) !== false) {
      return value;
    }
    if (Date.now() >= end) {
      throw new Error(`Timed out after ${timeout} ms waiting for ${what}`);
    }
    await new Promise((resolve) => setTimeout(resolve, interval));
  }
}

export class McpElicitationActions {
  /** A palette command, run from the workbench and not from inside a webview. */
  static async runCommand(title: string) {
    await TestUtils.waitForSuccess(async () => {
      await VSBrowser.instance.driver.switchTo().defaultContent();
      await new Workbench().executeCommand(title);
    });
  }

  /**
   * Shows the Continuous view. Unlike `continuous.focusContinuousInput` it
   * never toggles the view closed when its input already has the focus.
   */
  static async showChat() {
    await McpElicitationActions.runCommand("continuous.continueGUIView.focus");
  }

  /** True when the Continuous webview is on screen (from the workbench). */
  static async chatDisplayed(): Promise<boolean> {
    const driver = VSBrowser.instance.driver;
    await driver.switchTo().defaultContent();
    for (const iframe of await GUISelectors.getAllIframes(driver)) {
      const src = (await iframe.getAttribute("src")) ?? "";
      if (
        src.includes("extensionId=b1tninja.continuous") &&
        (await iframe.isDisplayed())
      ) {
        return true;
      }
    }
    return false;
  }

  /** Into the Continuous chat's React frame, once it is on screen. */
  static async enterChat(): Promise<WebView> {
    const { view } = await TestUtils.waitForSuccess(
      () => GUIActions.switchToReactIframe({ requireDisplayed: true }),
      DEFAULT_TIMEOUT.MD,
    );
    return view;
  }

  /** The text of the chat frame (the driver must be inside it). */
  static async pageText(): Promise<string> {
    return (await VSBrowser.instance.driver.executeScript(
      "return document.body ? document.body.innerText : ''",
    )) as string;
  }

  static async waitForText(text: string, timeout = DEFAULT_TIMEOUT.MD) {
    return waitFor(
      async () => (await McpElicitationActions.pageText()).includes(text),
      `"${text}" in the chat`,
      timeout,
    );
  }

  /**
   * A fresh session with `model` in Agent mode, and `message` sent: each test
   * starts its mock model's script from the first turn.
   */
  static async startSession(model: string, message: string): Promise<WebView> {
    await McpElicitationActions.showChat();
    await McpElicitationActions.runCommand("Continuous: New Session");
    const view = await McpElicitationActions.enterChat();
    await GUIActions.selectModelFromDropdown(view, model);
    await TestUtils.waitForSuccess(async () => {
      await (await GUISelectors.getModeDropdownButton(view)).click();
      await (
        await McpElicitationSelectors.getModeOption(view, "agent")
      ).click();
    }, DEFAULT_TIMEOUT.SM);
    const input = await TestUtils.waitForSuccess(() =>
      GUISelectors.getMessageInputFieldAtIndex(view, 0),
    );
    await input.sendKeys(message);
    await input.sendKeys(Key.ENTER);
    return view;
  }

  /**
   * Runs the model's tool call when the chat asks first. Returns once the call
   * is past that point: it was approved, the form is up, or `started` says
   * the server has the call (nothing was there to approve).
   */
  static async approveToolCall(
    view: WebView,
    started: () => boolean = () => false,
    timeout = DEFAULT_TIMEOUT.MD,
  ) {
    await waitFor(
      async () => {
        const accept =
          await McpElicitationSelectors.getAcceptToolCallButtons(view);
        if (accept.length > 0) {
          await accept[0].click();
          return true;
        }
        if (started()) return true;
        const forms = await McpElicitationSelectors.getForms(view);
        return forms.length > 0 ? true : undefined;
      },
      "the tool call to be offered for approval or to run",
      timeout,
    );
  }

  static async waitForForm(view: WebView, timeout = DEFAULT_TIMEOUT.MD) {
    return TestUtils.waitForSuccess(
      () => McpElicitationSelectors.getForm(view),
      timeout,
    );
  }

  /** Picks an option of a select field by its label, as Selenium's Select does. */
  static async choose(view: WebView, field: string, label: string) {
    await (await McpElicitationSelectors.getOption(view, field, label)).click();
  }

  /** Replaces a text field's value, through the keyboard as a person does. */
  static async type(view: WebView, field: string, text: string) {
    const input = await McpElicitationSelectors.getControl(view, field);
    await input.click();
    await input.sendKeys(Key.chord(TestUtils.osControlKey, "a"));
    await input.sendKeys(Key.BACK_SPACE);
    if (text) await input.sendKeys(text);
  }
}
