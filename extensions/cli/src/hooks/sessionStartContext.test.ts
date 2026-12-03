/**
 * SessionStart hooks: the context a hook prints reaches the model with the
 * first prompt, once. Real hook commands run through the real runner.
 */

import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { runHooks } from "./hookRunner.js";
import { runSessionStartHooks } from "./lifecycleHooks.js";
import { runUserPromptSubmitHooks } from "./promptHook.js";
import {
  setSessionStartContext,
  takeSessionStartContext,
} from "./sessionStartContext.js";
import type { HooksConfig } from "./types.js";

let hooksConfig: HooksConfig = {};
let dir: string;

vi.mock("../services/index.js", () => ({
  services: {
    hooks: {
      isReady: () => true,
      fireEvent: (input: any) => runHooks(hooksConfig, input, dir),
    },
    toolPermissions: { isReady: () => false },
  },
}));
vi.mock("../util/logger.js", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("../notify/attention.js", () => ({ notifyPerson: vi.fn() }));

function script(name: string, body: string): string {
  fs.writeFileSync(path.join(dir, `${name}.cjs`), body);
  return `node ${name}.cjs`;
}
const onStart = (command: string): HooksConfig => ({
  SessionStart: [{ hooks: [{ type: "command", command }] }],
});

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "session-start-"));
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
beforeEach(() => {
  hooksConfig = {};
  setSessionStartContext(undefined);
});

describe("SessionStart context", () => {
  it("is held after the hook runs and added to the first prompt only", async () => {
    hooksConfig = onStart(
      script("ctx", `process.stdout.write("branch: main, 3 open issues")`),
    );
    await runSessionStartHooks("startup", "model-x");

    const first = await runUserPromptSubmitHooks("fix the bug");
    expect(first.prompt).toContain("fix the bug");
    expect(first.prompt).toContain("branch: main, 3 open issues");

    const second = await runUserPromptSubmitHooks("and the next one");
    expect(second).toEqual({ prompt: "and the next one" });
  });

  it("reads additionalContext from a JSON answer", async () => {
    hooksConfig = onStart(
      script(
        "json",
        `process.stdout.write(JSON.stringify({hookSpecificOutput:{hookEventName:"SessionStart",additionalContext:"from json"}}))`,
      ),
    );
    await runSessionStartHooks("startup");
    expect(takeSessionStartContext()).toBe("from json");
  });

  it("adds nothing when the hook prints nothing", async () => {
    hooksConfig = onStart(script("quiet", ""));
    await runSessionStartHooks("startup");
    expect(await runUserPromptSubmitHooks("hello")).toEqual({
      prompt: "hello",
    });
  });

  it("keeps the context when the first prompt is blocked", async () => {
    hooksConfig = {
      ...onStart(script("ctx2", `process.stdout.write("kept")`)),
      UserPromptSubmit: [
        {
          hooks: [
            { type: "command", command: script("deny", "process.exit(2)") },
          ],
        },
      ],
    };
    await runSessionStartHooks("startup");
    const blocked = await runUserPromptSubmitHooks("nope");
    expect(blocked.blockedReason).toBeDefined();
    expect(takeSessionStartContext()).toBe("kept");
  });

  it("a new session start replaces context nobody used", async () => {
    setSessionStartContext("old");
    hooksConfig = onStart(script("ctx3", `process.stdout.write("new")`));
    await runSessionStartHooks("clear");
    expect(takeSessionStartContext()).toBe("new");
  });
});
