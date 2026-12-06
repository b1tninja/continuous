import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { expect } from "chai";
import { VSBrowser } from "vscode-extension-tester";

import {
  CANARY,
  ECHO_MODEL,
  EnvironmentDisclosureActions as Env,
  LoggedRequest,
  count,
  leaks,
  makeRepo,
  systemText,
  textOf,
  userMessages,
  withheldValues,
} from "../actions/EnvironmentDisclosure.actions";
import { McpElicitationActions as Chat } from "../actions/McpElicitation.actions";
import { DEFAULT_TIMEOUT } from "../constants";

/**
 * The environment disclosure in a real VS Code window with the built
 * extension (plans/research/env-disclosure-master-plan.md). The mock model
 * ENV ECHO LLM (test-continue/config.json, test-continue-yaml/config.yaml)
 * writes every request it receives to env-e2e-requests.jsonl in the global
 * folder (core/llm/llms/Mock.ts, LOG_REQUEST), so each case reads exactly
 * what the model was given: the system message, every message and every
 * tool description, after the webview built the request and core sent it.
 *
 * The workspace is a git repository made here, with a canary identity and a
 * token-shaped origin; a second one stands for "another folder". The cases
 * run in order: one session goes through two turns, a resume in the same
 * folder, then a resume in the other folder; the rollback switch is last.
 */

const BLOCK = '<context name="environment">';
const UPDATE = '<context name="environment-update">';
const SYSTEM_POINTER = `The workspace folder, today's date and the git branch are in a ${BLOCK} block in the first user message.`;
const PLATFORM: Record<string, string> = {
  linux: "Linux",
  darwin: "macOS",
  win32: "Windows",
};

const firstUser = (r: LoggedRequest) => userMessages(r)[0];
const lastUser = (r: LoggedRequest) => userMessages(r).at(-1)!;
const terminalTool = (r: LoggedRequest) =>
  r.tools.find((t) => t.name === "run_terminal_command");

/** The newest user message as typed, or with the date notice only. */
function onlyTypedOrDateNotice(r: LoggedRequest, typed: string) {
  const text = textOf(lastUser(r).content);
  const ok =
    text === typed ||
    text.startsWith(`${typed}\n${UPDATE}\nToday's date is now `) ||
    text.startsWith(`${typed}\n\n${UPDATE}\nToday's date is now `);
  expect(
    ok,
    `the newest message carries more than the date notice:\n${text}`,
  ).to.equal(true);
}

describe("The environment disclosure", function () {
  let root: string;
  let repoA: string;
  let repoB: string;
  let withheld: { what: string; value: string }[];
  let first: LoggedRequest;

  before(async function () {
    this.timeout(DEFAULT_TIMEOUT.XXLP);
    root = fs.mkdtempSync(path.join(os.tmpdir(), "env-e2e-"));
    repoA = makeRepo(root, "acme-api", "feature/env-e2e");
    repoB = makeRepo(root, "other-app", "release-env-e2e");
    withheld = withheldValues([repoA, repoB]);
    console.log(
      `withheld values checked: ${withheld.map((w) => w.what).join(", ")}`,
    );
    Env.clearLog();
    await Env.openFolder(repoA);
    await Chat.showChat();
  });

  after(async function () {
    this.timeout(DEFAULT_TIMEOUT.MD);
    fs.rmSync(root, { recursive: true, force: true });
  });

  afterEach(async function () {
    this.timeout(DEFAULT_TIMEOUT.MD);
    if (this.currentTest?.state === "failed") {
      const requests = Env.requests();
      console.log(
        [
          `--- chat text ---\n${await Env.chatText()}`,
          `--- ${requests.length} chat request(s) the model received ---`,
          ...requests.map((r) => JSON.stringify(r, null, 2)),
        ].join("\n"),
      );
    }
    await VSBrowser.instance.driver.switchTo().defaultContent();
  });

  it("is on by default: the system line and the first-message block, once each, with none of the withheld values", async function () {
    this.timeout(DEFAULT_TIMEOUT.XL * 2);
    await Chat.startSession(ECHO_MODEL, "ENV-E2E first");
    [first] = await Env.waitForRequests(1);
    await Chat.waitForText("Request");

    const system = systemText(first);
    expect(count(system, "<env>\nPlatform: "), system).to.equal(1);
    expect(system).to.include(
      `Platform: ${PLATFORM[os.platform()]} (${os.platform()}, ${os.arch()})`,
    );
    expect(count(system, SYSTEM_POINTER), system).to.equal(1);

    const all = first.messages.map((m) => textOf(m.content)).join("\n");
    // The system line names the block (once, above); the block itself is in
    // the first user message and nowhere else
    const users = userMessages(first)
      .map((m) => textOf(m.content))
      .join("\n");
    expect(count(users, BLOCK), "environment blocks in the messages").to.equal(
      1,
    );
    expect(count(all, `${BLOCK}\nSession facts`)).to.equal(1);
    const block = textOf(firstUser(first).content);
    expect(block.startsWith(BLOCK), block).to.equal(true);
    expect(block).to.include("Workspace folder: acme-api (");
    expect(block).to.include("on branch feature/env-e2e at the start");
    expect(block).to.include("ENV-E2E first");
    expect(all).not.to.include(UPDATE);

    // The terminal tool names the shell that runs commands, not the host's line
    const tool = terminalTool(first);
    expect(tool, "the terminal tool is offered").to.not.equal(undefined);
    const shell = path.basename(process.env.SHELL || "/bin/bash");
    expect(tool!.description).to.include(`Runs in ${shell}`);
    expect(tool!.description).not.to.include("Choose terminal commands");

    expect(leaks(first, withheld)).to.deep.equal([]);
  });

  it("sends the same environment bytes on the second request, so the cached prefix holds", async function () {
    this.timeout(DEFAULT_TIMEOUT.XL * 2);
    const view = await Chat.enterChat();
    await Env.send(view, "ENV-E2E second");
    const [, second] = await Env.waitForRequests(2);

    expect(JSON.stringify(firstUser(second).content)).to.equal(
      JSON.stringify(firstUser(first).content),
    );
    expect(systemText(second)).to.equal(systemText(first));
    expect(JSON.stringify(second.tools)).to.equal(JSON.stringify(first.tools));
    onlyTypedOrDateNotice(second, "ENV-E2E second");
    expect(leaks(second, withheld)).to.deep.equal([]);
  });

  it("keeps the workspace's git identity and token-shaped origin from the model", async function () {
    const requests = Env.requests();
    expect(requests.length).to.be.at.least(2);
    for (const r of requests) {
      const text = JSON.stringify(r);
      for (const value of [
        CANARY.name,
        CANARY.email,
        CANARY.token,
        CANARY.repoPath,
        "zz-canary",
      ]) {
        expect(text, `request ${r.n}`).not.to.include(value);
      }
    }
  });

  it("resumed in the same folder: the saved bytes and no change notice", async function () {
    this.timeout(DEFAULT_TIMEOUT.XL * 2);
    await Chat.runCommand("Continuous: New Session");
    const view = await Env.openNewestSession();
    await Chat.waitForText("ENV-E2E second");
    await Env.send(view, "ENV-E2E third");
    const third = (await Env.waitForRequests(3))[2];

    expect(JSON.stringify(firstUser(third).content)).to.equal(
      JSON.stringify(firstUser(first).content),
    );
    expect(systemText(third)).to.equal(systemText(first));
    expect(JSON.stringify(third.tools)).to.equal(JSON.stringify(first.tools));
    onlyTypedOrDateNotice(third, "ENV-E2E third");
  });

  it("resumed in another folder: the first bytes unchanged and one change notice with the new folder", async function () {
    this.timeout(DEFAULT_TIMEOUT.XXLP);
    await Env.openFolder(repoB);
    const view = await Env.openNewestSession();
    await Chat.waitForText("ENV-E2E third");
    await Env.send(view, "ENV-E2E fourth");
    const fourth = (await Env.waitForRequests(4))[3];

    expect(JSON.stringify(firstUser(fourth).content)).to.equal(
      JSON.stringify(firstUser(first).content),
    );
    expect(systemText(fourth)).to.equal(systemText(first));
    expect(JSON.stringify(fourth.tools)).to.equal(JSON.stringify(first.tools));

    const newest = textOf(lastUser(fourth).content);
    expect(newest.startsWith("ENV-E2E fourth"), newest).to.equal(true);
    const all = fourth.messages.map((m) => textOf(m.content)).join("\n");
    expect(count(all, "continues in another folder"), all).to.equal(1);
    expect(count(newest, "continues in another folder")).to.equal(1);
    expect(newest).to.include(UPDATE);
    expect(newest).to.include("Workspace folder: other-app (");
    expect(newest).to.include("on branch release-env-e2e at the start");
    expect(newest).not.to.include("acme-api");
    // The earlier user messages are as they were sent
    for (const [i, m] of userMessages(fourth).slice(1, -1).entries()) {
      expect(textOf(m.content), `user message ${i + 2}`).not.to.include(
        "continues in another folder",
      );
    }
    expect(leaks(fourth, withheld)).to.deep.equal([]);
  });

  it("environment.detail off (the rollback switch): main's prompt, nothing of the snapshot", async function () {
    this.timeout(DEFAULT_TIMEOUT.XXLP);
    const setting = await Env.detailSetting();
    // The settings UI shows the real default, not a level
    expect(await setting.getValue()).to.equal("unspecified");
    expect(await setting.getValues()).to.include.members([
      "unspecified",
      "off",
      "minimal",
      "standard",
      "full",
    ]);
    await setting.setValue("off");
    try {
      await Env.closeEditors();
      await Chat.startSession(ECHO_MODEL, "ENV-E2E legacy");
      const legacy = (await Env.waitForRequests(5))[4];

      const all = legacy.messages.map((m) => textOf(m.content)).join("\n");
      for (const marker of [
        BLOCK,
        UPDATE,
        "<env>",
        SYSTEM_POINTER,
        "Session facts, recorded at the start of this session",
      ]) {
        expect(all, `"${marker}" with the switch on`).not.to.include(marker);
      }
      expect(textOf(lastUser(legacy).content)).to.equal("ENV-E2E legacy");
      // Main's terminal tool text: the host's platform, architecture and shell
      const tool = terminalTool(legacy);
      expect(tool!.description).to.include(
        `Choose terminal commands and scripts optimized for ${os.platform()} and ${os.arch()} and shell `,
      );
      expect(tool!.description).not.to.include("Runs in ");
      expect(leaks(legacy, withheld)).to.deep.equal([]);
    } finally {
      const reset = await Env.detailSetting();
      await reset.setValue("unspecified");
      await Env.closeEditors();
    }
  });
});
