import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import type { ChatHistoryItem } from "core/index.js";
import type { EnvironmentSnapshot } from "core/util/environmentPrompt.js";
import type { ChatCompletionFunctionTool } from "openai/resources.mjs";
import { vi } from "vitest";

import {
  environmentContextBlock,
  resetEnvironmentContextBlock,
} from "../environmentContext.js";
import { getCurrentSession, startNewSession } from "../session.js";
import { multiEditTool } from "../tools/multiEdit.js";
import { presentPlanTool } from "../tools/presentPlan.js";
import { readFileTool } from "../tools/readFile.js";
import { runTerminalCommandTool } from "../tools/runTerminalCommand.js";
import { taskListTool } from "../tools/taskList.js";
import { writeFileTool } from "../tools/writeFile.js";

/**
 * Test-only: the CLI request scenarios of the prompt-segment tests. The system
 * message is the real `constructSystemMessage` over a fixed folder holding an
 * AGENTS.md and a rules file, the tools are real definitions, and the request
 * is the real `buildChatRequestBody`. Shared by the golden request test and
 * the manifest tests.
 */

// The resolved temp folder: on macOS os.tmpdir() is under /var, a link to
// /private/var, and after chdir the working directory is the /private spelling,
// which normalize() would not replace. On Windows it expands an 8.3 name.
/**
 * One folder per test worker. Test files run in parallel workers and
 * several of them write AGENTS.md in it (promptSegments.test.ts edits it to
 * show a rules change, staticSurvival.test.ts puts sentinels in it); a folder
 * every worker shared let one file's edit change another file's hashes.
 */
export function scenarioDirFor(workerId: string | number): string {
  return path.join(
    fs.realpathSync.native(os.tmpdir()),
    `cli-segment-scenario-${workerId}`,
  );
}

export const SCENARIO_DIR = scenarioDirFor(process.pid);
/**
 * Budget of a hook that builds the scenarios. The first build loads the system
 * message, the tools and core's prompt modules: about 6 s alone on this machine,
 * and past the 30 s default when ~40 other processes were running.
 */
export const SCENARIO_SETUP_TIMEOUT_MS = 120_000;
export const MODEL_ID = "claude-sonnet-4-6";

export interface CliScenarioSpec {
  mode: "normal" | "plan";
  /** A subagent's own prompt, joined after the base message as the executor does. */
  subagentPrompt?: string;
  history: ChatHistoryItem[];
  taskListBlock?: string;
  turnTail?: string;
  isCompacting?: boolean;
  /** Fake MCP tool names, in connection order. */
  mcp?: string[];
  /** The environment block's date. */
  date?: string;
  /**
   * The rollback switch's request (CONTINUOUS_ENV_DISCLOSURE=legacy, set by
   * the test): main's stand-in Bash tool, as main's goldens were recorded.
   */
  legacy?: boolean;
}

// Main's stand-in for the Bash tool (its real text names the host), kept for
// the rollback switch's comparison with main's goldens
const BASH_STAND_IN = {
  name: "Bash",
  description: "Run a shell command and return its output.",
  parameters: {
    required: ["command"],
    properties: { command: { type: "string" } },
  },
};

const user = (content: string): ChatHistoryItem => ({
  message: { role: "user", content },
  contextItems: [],
});
const assistant = (content: string): ChatHistoryItem => ({
  message: { role: "assistant", content },
  contextItems: [],
});

export const HISTORY: ChatHistoryItem[] = [
  user("Fix the bug in lexer.ts"),
  assistant("Looking at it."),
  user("Now add a test."),
];

export const SCENARIOS: Record<string, CliScenarioSpec> = {
  "cli-agent": {
    mode: "normal",
    history: HISTORY,
    taskListBlock: "<task_list>\n[>] 1. Add a test\n</task_list>",
    mcp: ["mcp__a__search", "mcp__b__fetch", "mcp__c__list"],
  },
  "cli-agent-plain": { mode: "normal", history: HISTORY },
  "cli-plan": { mode: "plan", history: HISTORY },
  "cli-subagent": {
    mode: "normal",
    subagentPrompt: "You review diffs and report only defects.",
    history: [user("Review the last commit.")],
  },
  "cli-compaction": {
    mode: "normal",
    isCompacting: true,
    history: [...HISTORY, user("<compaction prompt>")],
  },
  "cli-resume": { mode: "normal", history: HISTORY, date: "2026-11-09" },
};

function fakeMcp(name: string): ChatCompletionFunctionTool {
  return {
    type: "function",
    function: {
      name,
      description: `The ${name} tool.`,
      parameters: { type: "object", properties: {} },
    },
  };
}

interface CliTool {
  name: string;
  description: string;
  parameters: { required?: string[]; properties: unknown };
}

function toChatTool(t: CliTool): ChatCompletionFunctionTool {
  return {
    type: "function",
    function: {
      name: t.name,
      description: t.description,
      parameters: {
        type: "object",
        required: t.parameters.required,
        properties: t.parameters.properties as Record<string, unknown>,
      },
    },
  };
}

export function scenarioTools(
  spec: CliScenarioSpec,
): ChatCompletionFunctionTool[] {
  const builtins = [
    readFileTool,
    writeFileTool,
    // The real Bash tool: its shell sentence comes from the session's fixed
    // snapshot (scenarioSnapshot) and it names no folder, so the goldens are
    // the same on every machine.
    spec.legacy ? BASH_STAND_IN : runTerminalCommandTool,
    ...(spec.taskListBlock ? [taskListTool] : []),
    multiEditTool,
    ...(spec.mode === "plan" ? [presentPlanTool] : []),
  ] as unknown as CliTool[];
  return [...builtins.map(toChatTool), ...(spec.mcp ?? []).map(fakeMcp)];
}

/** The scenarios' environment: a Linux machine with bash, in a repository. */
export function scenarioSnapshot(localDay: string): EnvironmentSnapshot {
  return {
    version: 1,
    takenAt: `${localDay}T09:00:00.000Z`,
    localDay,
    platform: "linux",
    arch: "x64",
    shell: {
      shell: { kind: "bash", source: "spawned", label: "bash" },
      executable: "/bin/bash",
      os: { value: "linux", confidence: "known", source: "platform linux" },
    },
    workspace: { home: "/home/dev", user: "dev", cwd: "/home/dev/project" },
    git: { isRepo: true, branch: "main", statusZ: " M src/app.ts\0" },
  };
}

/** Writes the instruction files the system message reads and enters the folder. */
export function enterScenarioDir(): void {
  fs.mkdirSync(path.join(SCENARIO_DIR, ".continue", "rules"), {
    recursive: true,
  });
  fs.writeFileSync(
    path.join(SCENARIO_DIR, "AGENTS.md"),
    "# Project\nUse pnpm. Run the tests after a change.\n",
  );
  fs.writeFileSync(
    path.join(SCENARIO_DIR, ".continue", "rules", "style.md"),
    "---\nname: style\n---\nPrefer named exports.\n",
  );
  process.chdir(SCENARIO_DIR);
  removeStaleScenarioDirs();
}

/**
 * A worker is stopped without running exit handlers, so its folder stays;
 * the next run removes the ones a day old (a live worker's is newer).
 */
function removeStaleScenarioDirs(): void {
  const tmp = path.dirname(SCENARIO_DIR);
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  try {
    for (const name of fs.readdirSync(tmp)) {
      if (!name.startsWith("cli-segment-scenario")) continue;
      const dir = path.join(tmp, name);
      if (dir === SCENARIO_DIR) continue;
      try {
        if (fs.statSync(dir).mtimeMs < cutoff) {
          fs.rmSync(dir, { recursive: true, force: true });
        }
      } catch {
        // gone, or in use by a worker that is still running
      }
    }
  } catch {
    // the temp folder cannot be listed: nothing to sweep
  }
}

/** Machine-specific facts replaced by fixed words, so a hash is portable. */
export function normalize(text: string): string {
  return text
    .split(SCENARIO_DIR)
    .join("<CWD>")
    .split(SCENARIO_DIR.replace(/\\/g, "\\\\"))
    .join("<CWD>")
    .replace(/Platform: \w+/g, "Platform: <PLATFORM>")
    .replace(/Is directory a git repo: \w+/g, "Is directory a git repo: <GIT>");
}

export interface CliScenarioRequest {
  systemMessage: string;
  tools: ChatCompletionFunctionTool[];
  /** The request body's messages, as sent. */
  messages: unknown[];
  environmentBlock: string;
  spec: CliScenarioSpec;
}

/**
 * Builds a scenario's request with the real builders. `vi.mock` of the service
 * container (no config rules) must be in effect in the calling test.
 */
export async function buildCliScenario(
  spec: CliScenarioSpec,
): Promise<CliScenarioRequest> {
  // vitest.setup.ts mocks the module for other tests: take the real one
  const { constructSystemMessage } = await vi.importActual<
    typeof import("../systemMessage.js")
  >("../systemMessage.js");
  const { buildChatRequestBody } = await import("./requestBody.js");
  // The user's own settings file must not leak into a golden.
  const priorGlobalDir = process.env.CONTINUOUS_GLOBAL_DIR;
  process.env.CONTINUOUS_GLOBAL_DIR = path.join(
    os.tmpdir(),
    "continuous-golden-no-settings",
  );
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(`${spec.date ?? "2026-11-10"}T09:00:00Z`));
  resetEnvironmentContextBlock();
  // A fixed snapshot on a fresh session, so the environment bytes are the
  // same on every machine (the real gatherer is tested in core)
  startNewSession();
  getCurrentSession().environment = {
    snapshot: scenarioSnapshot(spec.date ?? "2026-11-10"),
    detail: "standard",
  };
  try {
    // Machine facts (folder, platform) become fixed words: hashes are portable.
    const base = normalize(
      await constructSystemMessage(spec.mode, undefined, undefined, false, {
        model: MODEL_ID,
      }),
    );
    const systemMessage = spec.subagentPrompt
      ? `${base}\n\n${spec.subagentPrompt}`
      : base;
    const tools = scenarioTools(spec);
    const body = buildChatRequestBody({
      model: { name: "m", provider: "anthropic", model: MODEL_ID } as never,
      chatHistory: spec.history,
      systemMessage,
      tools,
      taskListBlock: spec.taskListBlock,
      isCompacting: spec.isCompacting,
      turnTail: spec.turnTail,
    });
    return {
      systemMessage,
      tools,
      messages: body.messages,
      environmentBlock: environmentContextBlock(),
      spec,
    };
  } finally {
    vi.useRealTimers();
    if (priorGlobalDir === undefined) delete process.env.CONTINUOUS_GLOBAL_DIR;
    else process.env.CONTINUOUS_GLOBAL_DIR = priorGlobalDir;
  }
}
