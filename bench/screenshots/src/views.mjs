// The named views the tool can draw. A view is a fixture of
// harness/fixtures.ts (the state the real app is put into) plus a short note.
// Keep this list in step with FIXTURES there; test/views.test.mjs checks it.
export const VIEWS = {
  chat: {
    fixture: "idle",
    note: "a new, empty chat with the input and its toolbar",
  },
  conversation: {
    fixture: "conversation",
    note: "a finished exchange with markdown and a code block",
  },
  streaming: { fixture: "streaming", note: "a reply that is still arriving" },
  "stream-waiting": {
    fixture: "stream-waiting",
    note: "the activity line: 12 s waiting for the first token",
  },
  "stream-tool-call": {
    fixture: "stream-tool-call",
    note: "the activity line and the card while a long create_new_file streams",
  },
  "stream-silent": {
    fixture: "stream-silent",
    note: "the activity line after 20 s with no data",
  },
  "stream-silent-whole": {
    fixture: "stream-silent-whole",
    note: "the same silence with a provider that sends tool calls whole",
  },
  "stream-running": {
    fixture: "stream-running",
    note: "a tool that has run for 42 s in an agent turn",
  },
  "tool-call": {
    fixture: "tool-call",
    note: "a terminal command card waiting for approval",
  },
  approval: {
    fixture: "approval",
    stack: true,
    note: "three calls waiting for approval: a long command, a path outside the workspace, an MCP tool",
  },
  "crowded-stack": {
    fixture: "crowded-stack",
    stack: true,
    note: "an approval waiting, three tasks and two queued messages above the prompt; shoot it with --height 400 to see what a short panel leaves of the chat (measured: src/stack.mjs)",
  },
  "tool-call-done": {
    fixture: "tool-call-done",
    note: "the same command after it ran",
  },
  held: {
    fixture: "held",
    note: "a reply held back while it is checked for a tool request",
  },
  dialect: {
    fixture: "dialect",
    note: "the notice that a model wrote a tool request as plain text",
  },
  "attach-open": {
    fixture: "attach-open",
    note: 'the "+" menu at the left of the prompt, open',
  },
  "status-row": {
    fixture: "status-row",
    note: "the row under the prompt after a reply: usage, reasoning, prompt cache",
  },
  "usage-open": {
    fixture: "usage-open",
    note: "the usage breakdown, opened from the readout under the prompt",
  },
  "context-open": {
    fixture: "context-open",
    note: "what the context holds, opened from the context meter under the prompt",
  },
  "preset-open": {
    fixture: "preset-open",
    note: "the preset picker above the input, open: a glyph and a tone for each preset",
  },
  loop: {
    fixture: "loop",
    note: "Loop mode: the plan card, per-item budgets and loop controls",
  },
  "loop-running": {
    fixture: "loop-running",
    note: "Loop mode, running item 2: the status line with Now:, progress, round and budget",
  },
  "loop-questions": {
    fixture: "loop-questions",
    note: "Loop mode with three questions waiting: the Needs you tray shows one at a time",
  },
  "tall-question": {
    fixture: "tall-question",
    stack: true,
    note: "a plan's three long decisions in the Questions panel, after a conversation; shoot it with --height 400 (measured: src/stack.mjs)",
  },
  "loop-tall-question": {
    fixture: "loop-tall-question",
    stack: true,
    note: "Loop mode after a conversation, with one long question in the Needs you tray; shoot it with --height 440 (measured: src/stack.mjs)",
  },
  "loop-replan": {
    fixture: "loop-replan",
    note: "Loop mode with a re-plan waiting: the Needs you tray holds Review diff, Keep planning and Accept plan",
  },
  "loop-failed": {
    fixture: "loop-failed",
    note: "Loop mode, a failed item being repaired: the red state",
  },
  "loop-finished": {
    fixture: "loop-finished",
    note: "Loop mode, every item done: the green state, Close",
  },
  "loop-stopped": {
    fixture: "loop-stopped",
    note: "Loop mode stopped by the person: Resume and Close",
  },
  "loop-settings-open": {
    fixture: "loop-settings-open",
    note: "Loop mode with the gear opened: strategy, Parallel and the note",
  },
  "loop-plan-tile": {
    fixture: "loop-plan-tile",
    note: "Loop mode: the plan card as a collapsed tile (title, file link, round line, one root row)",
  },
  "loop-plan-running": {
    fixture: "loop-plan-running",
    note: "Loop mode: the plan tree open while running: done fold, current item with live lines, upcoming rows, trace and auto-answer",
  },
  "loop-plan-waiting": {
    fixture: "loop-plan-waiting",
    note: "Loop mode: a re-plan waits to be accepted: dropped struck through, new to-do, kept folded; opens by itself",
  },
  "loop-plan-failed": {
    fixture: "loop-plan-failed",
    note: "Loop mode: an item failed and a repair runs: check output, fix-forward line; opens by itself",
  },
  "loop-plan-finished": {
    fixture: "loop-plan-finished",
    note: "Loop mode: finished, every to-do done folded into one row",
  },
  "loop-idgaf": {
    fixture: "loop-idgaf",
    note: "Loop mode at IDGAF with seven blocked calls: the one-line IDGAF chip and the blocked badge in the mode bar",
  },
  "loop-blocked-open": {
    fixture: "loop-blocked-open",
    note: "Loop mode: the Recently blocked list opened from its badge",
  },
  "settings-models": {
    fixture: "settings-models",
    note: "Settings, Models tab: In use, Connections (none yet), four folds",
  },
  "settings-models-connections": {
    fixture: "settings-models-connections",
    note: "Settings, Models tab with three provider connections under In use, and the folds' one-line states",
  },
  "settings-models-accounts": {
    fixture: "settings-models-accounts",
    note: "Settings, Models tab with the Accounts fold open (opened by &section=accounts): the provider accounts of providers.yaml",
  },
  "settings-rules": { fixture: "settings-rules", note: "Settings, Rules tab" },
  "settings-permissions": {
    fixture: "settings-permissions",
    note: "Settings, Permissions tab, Rules view (render only)",
  },
  "permissions-levels": {
    fixture: "permissions-levels",
    note: "Settings, Permissions, Levels: the preset, the five levels, Plans and questions folded, Skip the confirmation",
  },
  "permissions-protections": {
    fixture: "permissions-protections",
    note: "Settings, Permissions, Protections: the locks, then four folds closed, each with its one-line state",
  },
  "permissions-protections-open": {
    fixture: "permissions-protections-open",
    note: "Settings, Permissions, Protections, with Commands and secrets open (opened by &section=commands-secrets)",
  },
  "settings-configs": {
    fixture: "settings-configs",
    note: "Settings, Configs tab",
  },
  "settings-general-index": {
    fixture: "settings-general-index",
    note: "Settings, General, with Codebase index and docs open, reached through the old Indexing link (?tab=indexing)",
  },
  "settings-general": {
    fixture: "settings-general",
    note: "Settings, General tab, with Codebase index and docs folded to its one-line state",
  },
  "settings-help": { fixture: "settings-help", note: "Settings, Help tab" },
  "agents-running": {
    fixture: "agents-running",
    note: "the agents panel: Active and Done groups, long names, unknown costs",
  },
  "agents-ended": {
    fixture: "agents-ended",
    note: "the agents panel after every agent ended (Done folded), one interrupted",
  },
  catalogue: {
    fixture: "catalogue",
    note: "OpenRouter provider setup with the one-time prompt to pull the model list",
  },
  "bedrock-ok": {
    fixture: "bedrock-ok",
    note: "Bedrock Test connection, success",
  },
  "bedrock-fail": {
    fixture: "bedrock-fail",
    note: "Bedrock Test connection, failure",
  },
  "permissions-editor": {
    fixture: "permissions-editor",
    note: "Settings, Permissions, with the add-rule form open on a rule that allows every command",
  },
  "permissions-loading": {
    fixture: "permissions-loading",
    note: "Settings, Permissions, while the rules are read, with the slow-read line",
  },
  "permissions-error": {
    fixture: "permissions-error",
    note: "Settings, Permissions, when the read failed: the error and Retry",
  },
  "permissions-intro": {
    fixture: "permissions-intro",
    note: "Settings, Permissions, Levels, with the first-run overview card",
  },
  "chat-first-run": {
    fixture: "chat-first-run",
    note: "a new chat for a first-time user, with the one-line first-run notice",
  },
  "audit-list": {
    fixture: "audit-list",
    note: "Settings, Permissions, Recent calls: decisions, who decided, agents, filters",
  },
  "audit-inbox": {
    fixture: "audit-inbox",
    note: "Settings, Permissions, Inbox: open asks oldest first, ages, possibly-ended label, Show older",
  },
  "onboarding-local": {
    fixture: "onboarding-local",
    note: 'Onboarding, "Nothing yet": Ollama running with the suggested model, and the links to get a key',
  },
  "onboarding-local-chooser": {
    fixture: "onboarding-local-chooser",
    note: "Onboarding, the start screen (What do you have?) with two servers found on this computer",
  },
  "onboarding-local-server": {
    fixture: "onboarding-local-server",
    note: 'Onboarding, "A server on my network": the connection step with More open',
  },
  "loop-frame-running": {
    fixture: "loop-frame-running",
    note: "the gradient loop frame round a stand-in loop dock, running",
  },
  "loop-frame-waiting": {
    fixture: "loop-frame-waiting",
    note: "the loop frame, solid amber: waiting on you",
  },
  "loop-frame-failed": {
    fixture: "loop-frame-failed",
    note: "the loop frame, solid red: an item failed, repairing",
  },
  "loop-frame-finished": {
    fixture: "loop-frame-finished",
    note: "the loop frame, solid green: finished",
  },
  "loop-frame-stopped": {
    fixture: "loop-frame-stopped",
    note: "the loop frame, solid grey: stopped",
  },
  "settings-tools": {
    fixture: "settings-tools",
    note: "Settings, Tools tab from the top: built-in tools, then MCP servers",
  },
  "settings-tools-mcp": {
    fixture: "settings-tools-mcp",
    note: "Settings, MCP servers tab, at a server with its tools listed and the control that sets them all",
  },
  "settings-mcp": {
    fixture: "settings-mcp",
    note: "Settings, MCP servers tab: servers saved for all projects and for the workspace, one that failed to start, one read-only",
  },
  "settings-mcp-untrusted": {
    fixture: "settings-mcp-untrusted",
    note: "the same with the notice for a folder whose MCP servers are not trusted",
  },
  "settings-mcp-empty": {
    fixture: "settings-mcp-empty",
    note: "Settings, MCP servers tab with no server: what one is, and Add a server",
  },
  "mcp-dialog": {
    fixture: "mcp-dialog",
    note: "Add MCP server: the basic part, a command with arguments and a secret",
  },
  "mcp-dialog-advanced": {
    fixture: "mcp-dialog-advanced",
    note: "Add MCP server with Advanced open: each setting says what happens while it is not set",
  },
  "mcp-dialog-url": {
    fixture: "mcp-dialog-url",
    note: "Add MCP server for a remote server, Advanced open at the transport",
  },
  "mcp-dialog-confirm-run": {
    fixture: "mcp-dialog-confirm-run",
    note: "Add MCP server asking before Test runs the command: exactly what will run",
  },
  "mcp-dialog-failed-test": {
    fixture: "mcp-dialog-failed-test",
    note: "Add MCP server after a Test that failed: command not found, with the PATH searched",
  },
  "drop-target": {
    fixture: "drop-target",
    note: "the chat input while a file is dragged over it: the drop target and the VS Code Shift hint",
  },
  "drop-refused": {
    fixture: "drop-refused",
    note: "the chat input after a drop of .env and a file outside the workspace: the refusal note",
  },
  "drop-snapshot": {
    fixture: "drop-snapshot",
    note: "the chat input after a drop of a text file and a binary from the file manager: a snapshot chip with its badge, and the note",
  },
  "setup-long-model": {
    fixture: "setup-long-model",
    note: "the provider setup form in the onboarding card, at its model list, with long model ids",
  },
  "setup-dialog": {
    fixture: "setup-dialog",
    note: "the same model list in the app dialog, as Manage models opens it",
  },
  "setup-start-found": {
    fixture: "setup-start-found",
    note: '"Add a model" in the app dialog: What do you have?, with two servers found on this computer',
  },
  "setup-start-none": {
    fixture: "setup-start-none",
    note: '"Add a model" start screen when nothing answers on this computer',
  },
  "setup-models-local": {
    fixture: "setup-models-local",
    note: "the models step of a found server: context, price and tools, with a long model id",
  },
  "setup-use-for": {
    fixture: "setup-use-for",
    note: '"Use for": the roles the new model gets, with what each role uses now',
  },
  "setup-test-failed": {
    fixture: "setup-test-failed",
    note: "the connection step after a test that got no answer from a server on this computer",
  },
  history: {
    fixture: "history",
    note: "History: a few sessions with long titles, and the search box",
  },
  "message-error": {
    fixture: "message-error",
    note: "a message whose render throws: the error, its stack and Restart in place of the message",
  },
  "context-60": {
    fixture: "context-60",
    note: 'a reply at 62% context: "Compact conversation" is spelled out in the row under the reply',
  },
  "thinking-menu": {
    fixture: "thinking-menu",
    note: "a reasoning model with a long name: the Thinking menu beside the model in the input row",
  },
  "long-prompt": {
    fixture: "long-prompt",
    scrollbars: true,
    note: "a prompt long enough to scroll inside the input, with scrollbars drawn (dark theme: the colour of the track)",
  },
  "zoom-150": {
    fixture: "status-row",
    zoom: 1.5,
    note: "status-row at 150% zoom: the width is the panel's, the page has two thirds of it in CSS pixels",
  },
  "model-overview-cloud": {
    fixture: "model-overview-cloud",
    note: "Configure, Overview: a cloud model through an account, with a role the person set and a timeout from the account",
  },
  "model-overview-catalog": {
    fixture: "model-overview-catalog",
    note: "Configure for a catalog model's variant: values from the catalog model, the variant and the account",
  },
  "model-overview-ollama": {
    fixture: "model-overview-ollama",
    note: "Configure, Overview: a local Ollama model whose server reported its window",
  },
  "model-overview-assumed": {
    fixture: "model-overview-assumed",
    note: "Configure, Overview: a local server that reports no window, so 32,768 is assumed and no output cap is sent",
  },
  "model-config-generation": {
    fixture: "model-config-generation",
    note: "Configure, Generation: every field says Set by you or what Not set does",
  },
};

export const VIEW_NAMES = Object.keys(VIEWS);

export const DEFAULTS = {
  widths: [300, 800],
  themes: ["dark", "light"],
  height: 700,
};

/** "a,b" or "a" or "all" to a list of known view names; throws on an unknown one. */
export function parseViews(value) {
  if (!value || value === "all") return [...VIEW_NAMES];
  const names = value
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  for (const n of names) {
    if (!VIEWS[n]) {
      throw new Error(`Unknown view "${n}". Known: ${VIEW_NAMES.join(", ")}`);
    }
  }
  return names;
}

/** "300,800" to [300, 800]; each must be a whole number from 200 to 3000. */
export function parseWidths(value) {
  if (!value) return [...DEFAULTS.widths];
  return value.split(",").map((s) => {
    const n = Number(s.trim());
    if (!Number.isInteger(n) || n < 200 || n > 3000) {
      throw new Error(`Bad width "${s}": a whole number from 200 to 3000`);
    }
    return n;
  });
}

/** "dark,light" or "both" to a list of themes. */
export function parseThemes(value) {
  if (!value || value === "both") return [...DEFAULTS.themes];
  return value.split(",").map((s) => {
    const t = s.trim();
    if (t !== "dark" && t !== "light" && t !== "hc") {
      throw new Error(`Bad theme "${s}": dark, light or hc`);
    }
    return t;
  });
}

/** The file name of one picture. */
export function shotName(view, width, theme) {
  return `${view}-${width}-${theme}.png`;
}

/** The full list of pictures for a request, in a stable order. */
export function planJobs({ views, widths, themes, height }) {
  const jobs = [];
  for (const view of views) {
    for (const width of widths) {
      for (const theme of themes) {
        jobs.push({
          view,
          fixture: VIEWS[view].fixture,
          width,
          height,
          theme,
          name: shotName(view, width, theme),
          ...(VIEWS[view].zoom ? { zoom: VIEWS[view].zoom } : {}),
          ...(VIEWS[view].scrollbars ? { scrollbars: true } : {}),
          ...(VIEWS[view].stack ? { stack: true } : {}),
        });
      }
    }
  }
  return jobs;
}
