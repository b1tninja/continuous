import { act, screen, waitFor, within } from "@testing-library/react";
import type { MCPServerStatus, Tool } from "core";
import type {
  McpWizardListing,
  McpWizardScopesResponse,
} from "core/config/mcpWizard/protocolHandlers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MockIdeMessenger } from "../../../context/MockIdeMessenger";
import { useAppSelector } from "../../../redux/hooks";
import { updateConfig } from "../../../redux/slices/configSlice";
import {
  setToolPolicy,
  toggleToolGroupSetting,
} from "../../../redux/slices/uiSlice";
import { renderWithProviders } from "../../../util/test/render";
import { McpServerCard } from "./McpServerCard";
import { deferredTools, knownWindow, mcpToolCost } from "./McpToolCost";

const USER_FILE = "C:\\Users\\dev\\.continuous\\config.yaml";
const FOLDER = "C:\\work\\shop";
const PROJECT_FILE = `${FOLDER}\\.continuous\\mcpServers\\docs.yaml`;
const SITES: McpWizardListing["plaintextSecrets"] = [
  { where: "env", key: "API_KEY" },
  { where: "args", key: "arg3" },
];

const server = (over: Partial<MCPServerStatus> = {}) =>
  ({
    id: "docs",
    name: "docs",
    type: "stdio",
    command: "npx",
    args: [],
    status: "connected",
    errors: [],
    infos: [],
    prompts: [],
    resources: [],
    resourceTemplates: [],
    tools: [],
    isProtectedResource: false,
    configSource: "user",
    ...over,
  }) as MCPServerStatus;

const listing = (over: Partial<McpWizardListing> = {}): McpWizardListing => ({
  name: "docs",
  scope: "user",
  file: USER_FILE,
  transport: "stdio",
  target: "npx",
  secrets: [],
  envNames: ["API_KEY"],
  headerNames: [],
  ...over,
});

const projectListing = listing({
  scope: "project",
  file: PROJECT_FILE,
  folder: FOLDER,
  plaintextSecrets: SITES,
});
const projectServer = (over: Partial<MCPServerStatus> = {}) =>
  server({
    configSource: "workspace",
    sourceFile: "file:///c%3A/work/shop/.continuous/mcpServers/docs.yaml",
    ...over,
  });

const scopes = (
  trust: "trusted" | "untrusted" = "trusted",
): McpWizardScopesResponse => ({
  user: { file: USER_FILE, exists: true },
  folders: [{ dir: FOLDER, name: "shop", mcpDir: FOLDER, trust }],
  secretStore: { kind: "secure", envFile: "C:\\Users\\dev\\.continuous\\.env" },
  defaults: {
    connectionTimeoutMs: 20_000,
    probeTimeoutMs: 20_000,
    toolCallTimeoutMs: 60_000,
    inheritedEnv: ["PATH"],
  },
});

/** A tool whose serialized definition is `chars` characters long. */
function tool(name: string, chars = 400, group = "docs"): Tool {
  const base = JSON.stringify({ name, description: "" }).length;
  return {
    type: "function",
    displayTitle: name,
    readonly: false,
    group,
    function: { name, description: "x".repeat(chars - base) },
  } as Tool;
}

let m: MockIdeMessenger;
let sent: { type: string; data: any }[];
const onChanged = vi.fn();

function handle(type: string, answer: (data: any) => unknown) {
  (m.responseHandlers as any)[type] = async (data: unknown) => {
    sent.push({ type, data });
    return answer(data);
  };
}

function DialogHost() {
  const message = useAppSelector((s) => s.ui.dialogMessage);
  const show = useAppSelector((s) => s.ui.showDialog);
  return show ? <div data-testid="app-dialog">{message}</div> : null;
}

async function show(props: {
  server?: MCPServerStatus;
  saved?: McpWizardListing;
  scopes?: McpWizardScopesResponse;
  tools?: Tool[];
}) {
  const s = props.server ?? server();
  const r = await renderWithProviders(
    <>
      <McpServerCard
        server={s}
        allToolsOff={false}
        duplicateDetection={{}}
        saved={props.saved}
        allSaved={props.saved ? [props.saved] : []}
        scopes={props.scopes ?? scopes()}
        onChanged={onChanged}
      />
      <DialogHost />
    </>,
    { mockIdeMessenger: m },
  );
  await act(async () => {
    r.store.dispatch(
      updateConfig({
        ...r.store.getState().config.config,
        tools: props.tools ?? [],
        mcpServerStatuses: [s],
      }),
    );
  });
  return r;
}

async function menu(user: any) {
  await user.click(screen.getByRole("button", { name: "Actions for docs" }));
  return (await screen.findAllByRole("menuitem")).map((o) =>
    o.textContent?.trim(),
  );
}

async function choose(user: any, name: string) {
  await menu(user);
  await user.click(screen.getByRole("menuitem", { name }));
}

beforeEach(() => {
  m = new MockIdeMessenger();
  sent = [];
  onChanged.mockReset();
});
afterEach(() => vi.restoreAllMocks());

describe("Copy as JSON", () => {
  const JSON_TEXT = '{\n  "mcpServers": {}\n}';

  it("copies the text core built and says what was replaced", async () => {
    handle("mcp/exportJson", () => ({
      ok: true,
      json: JSON_TEXT,
      replaced: ["DOCS_API_KEY"],
      omitted: ["connectionTimeout"],
    }));
    const { user } = await show({ saved: listing() });
    const writeText = vi
      .spyOn(navigator.clipboard, "writeText")
      .mockResolvedValue(undefined);
    await choose(user, "Copy as JSON");
    const note = await screen.findByTestId("mcp-copy-note");
    expect(sent).toEqual([
      { type: "mcp/exportJson", data: { name: "docs", scope: "user" } },
    ]);
    expect(writeText).toHaveBeenCalledWith(JSON_TEXT);
    expect(note.getAttribute("role")).toBe("status");
    expect(note.textContent).toBe(
      "Copied docs as JSON. 1 credential written in its file was replaced by a variable. Whoever uses the copy supplies this variable: DOCS_API_KEY. Left out: connectionTimeout.",
    );
  });

  it("says why when core or the clipboard refuses", async () => {
    handle("mcp/exportJson", () => ({ ok: false, error: "It is gone." }));
    const { user } = await show({ saved: listing() });
    const writeText = vi
      .spyOn(navigator.clipboard, "writeText")
      .mockRejectedValue(new Error("blocked"));
    await choose(user, "Copy as JSON");
    expect((await screen.findByTestId("mcp-copy-note")).textContent).toBe(
      "Could not copy docs: It is gone.",
    );
    expect(writeText).not.toHaveBeenCalled();

    handle("mcp/exportJson", () => ({
      ok: true,
      json: JSON_TEXT,
      replaced: [],
      omitted: [],
    }));
    await choose(user, "Copy as JSON");
    await waitFor(() =>
      expect(screen.getByTestId("mcp-copy-note").textContent).toBe(
        "Could not copy docs: the clipboard is blocked.",
      ),
    );
    expect(screen.getByTestId("mcp-copy-note").getAttribute("role")).toBe(
      "alert",
    );
  });

  it("can be chosen with the keyboard, more than once", async () => {
    handle("mcp/exportJson", () => ({
      ok: true,
      json: JSON_TEXT,
      replaced: [],
      omitted: [],
    }));
    const { user } = await show({ saved: listing() });
    vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    for (let n = 1; n <= 2; n++) {
      screen.getByRole("button", { name: "Actions for docs" }).focus();
      await user.keyboard("{ArrowDown}");
      await screen.findByRole("menuitem", { name: "Copy as JSON" });
      // Edit, Edit the file, Move to this workspace, Duplicate, Copy as JSON
      await user.keyboard("{Home}{ArrowDown>4/}{Enter}");
      await waitFor(() => expect(sent).toHaveLength(n));
    }
  });

  it("is not offered for a server core cannot read from its file", async () => {
    const { user } = await show({});
    expect(await menu(user)).not.toContain("Copy as JSON");
  });
});

describe("the card's menu", () => {
  const button = () => screen.getByRole("button", { name: "Actions for docs" });

  it("is a menu button that Enter opens and Escape closes", async () => {
    const { user } = await show({ saved: listing() });
    expect(button().getAttribute("aria-haspopup")).toBe("menu");
    act(() => button().focus());
    await user.keyboard("{Enter}");
    const list = await screen.findByRole("menu");
    await waitFor(() => expect(document.activeElement).toBe(list));
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(document.activeElement).toBe(button());
  });

  it("runs its older items from the keyboard", async () => {
    handle("mcp/reloadServer", () => undefined);
    const { user } = await show({ saved: listing() });
    act(() => button().focus());
    await user.keyboard("{Enter}");
    await screen.findByRole("menuitem", { name: "Reload" });
    await user.keyboard("{End}{Enter}");
    await waitFor(() =>
      expect(sent).toEqual([
        { type: "mcp/reloadServer", data: { id: "docs" } },
      ]),
    );

    act(() => button().focus());
    await user.keyboard("{Enter}");
    await screen.findByRole("menuitem", { name: "Remove" });
    // Edit, Edit the file, Move to this workspace, Duplicate, Copy as JSON, Remove
    await user.keyboard("{Home}{ArrowDown>5/}{Enter}");
    expect((await screen.findByTestId("app-dialog")).textContent).toContain(
      "Remove MCP server",
    );
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Cancel" }),
      ),
    );
    await user.keyboard("{Enter}");
    await waitFor(() => expect(document.activeElement).toBe(button()));
  });
});

describe("Move to secrets", () => {
  const saved = listing({ plaintextSecrets: SITES });
  const moved = {
    ok: true,
    name: "docs",
    file: USER_FILE,
    secretsStored: ["DOCS_API_KEY", "DOCS_ARG3"],
    storage: "secure",
    warnings: [],
  };

  it("is not offered when there is nothing to move", async () => {
    const { user } = await show({ saved: listing() });
    expect(screen.queryByTestId("mcp-plaintext-hint")).toBeNull();
    expect(await menu(user)).not.toContain("Move to secrets…");
  });

  it("names the keys, waits for a yes, then reports the result", async () => {
    handle("mcp/moveToSecrets", () => moved);
    const { user } = await show({ saved });
    expect(screen.getByTestId("mcp-plaintext-hint").textContent).toContain(
      "2 credentials in plain text",
    );
    await choose(user, "Move to secrets…");
    const text = (await screen.findByTestId("app-dialog")).textContent ?? "";
    expect(text).toContain("API_KEY (environment variable)");
    expect(text).toContain("argument 3");
    expect(text).toContain("the editor's secure storage");
    expect(text).toContain(USER_FILE);
    expect(text).not.toContain("trust");

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(sent).toEqual([]);

    await choose(user, "Move to secrets…");
    const dialog = within(await screen.findByTestId("app-dialog"));
    await user.click(dialog.getByRole("button", { name: "Move to secrets" }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(sent).toEqual([
      {
        type: "mcp/moveToSecrets",
        data: {
          target: { name: "docs", scope: "user" },
          consent: true,
          approved: SITES,
        },
      },
    ]);
    expect(onChanged).toHaveBeenCalledWith(
      `Moved 2 credentials of docs to the editor's secure storage: DOCS_API_KEY, DOCS_ARG3. ${USER_FILE} now refers to them by name.`,
      "ok",
    );
  });

  it("reports a refusal from core", async () => {
    handle("mcp/moveToSecrets", () => ({
      ok: false,
      reason: "changed",
      error: "Nothing was moved.",
    }));
    const { user } = await show({ saved });
    await choose(user, "Move to secrets…");
    await user.click(
      within(await screen.findByTestId("app-dialog")).getByRole("button", {
        name: "Move to secrets",
      }),
    );
    await waitFor(() =>
      expect(onChanged).toHaveBeenCalledWith("Nothing was moved.", "error"),
    );
  });

  it("warns that a workspace folder has to be trusted again", async () => {
    handle("mcp/moveToSecrets", () => ({
      ...moved,
      file: PROJECT_FILE,
      storage: "env",
      trustAgain: true,
    }));
    const { user } = await show({
      server: projectServer(),
      saved: projectListing,
    });
    await choose(user, "Move to secrets…");
    const dialog = await screen.findByTestId("app-dialog");
    expect(dialog.textContent).toContain(
      "ask you to trust this folder's MCP servers again",
    );
    await user.click(
      within(dialog).getByRole("button", { name: "Move to secrets" }),
    );
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(sent[0].data.target).toEqual({
      name: "docs",
      scope: "project",
      folder: FOLDER,
    });
    expect(onChanged.mock.calls[0][0]).toContain(
      "C:\\Users\\dev\\.continuous\\.env",
    );
    expect(onChanged.mock.calls[0][0]).toContain(
      "Trust this folder's configuration again",
    );
    expect(onChanged.mock.calls[0][0]).toContain("rotate them");
  });

  it("says that a key in the address is still sent there", async () => {
    const { user } = await show({
      saved: listing({ plaintextSecrets: [{ where: "url", key: "token" }] }),
    });
    await choose(user, "Move to secrets…");
    const text = (await screen.findByTestId("app-dialog")).textContent ?? "";
    expect(text).toContain("token (in the address)");
    expect(text).toContain("accepts the key in a header");
  });

  it.each([
    [
      "the folder is not trusted",
      {
        server: projectServer(),
        saved: projectListing,
        scopes: scopes("untrusted"),
      },
    ],
    [
      "the server is held for trust",
      {
        server: projectServer({ projectTrust: "required" }),
        saved: projectListing,
      },
    ],
    [
      "the server is read-only",
      { server: server({ sourceFile: "C:\\x\\claude.json" }) },
    ],
    [
      "the server comes from another file",
      {
        server: projectServer({
          sourceFile: `${FOLDER}\\.continue\\mcpServers\\docs.yaml`,
        }),
        saved: projectListing,
      },
    ],
  ])("is not offered when %s", async (_why, props) => {
    const { user } = await show(props);
    expect(screen.queryByTestId("mcp-plaintext-hint")).toBeNull();
    expect(await menu(user)).not.toContain("Move to secrets…");
  });
});

describe("tool cost", () => {
  const cost = () => screen.getByTestId("mcp-tool-cost").textContent;

  it("shows the count and the measured size, and follows the switches", async () => {
    const { store } = await show({
      tools: [tool("a", 400), tool("b", 800), tool("other", 400, "else")],
    });
    expect(cost()).toBe("2 tools, about 300 tokens per request.");
    expect(screen.queryByTestId("mcp-tool-cost-note")).toBeNull();

    await act(async () => {
      store.dispatch(setToolPolicy({ toolName: "b", policy: "disabled" }));
    });
    expect(cost()).toBe("1 of 2 tools on, about 100 tokens per request.");

    await act(async () => {
      store.dispatch(toggleToolGroupSetting("docs"));
    });
    expect(cost()).toBe("0 of 2 tools on, no tokens per request.");
  });

  it("adds the note above 2,000 tokens", async () => {
    const { store } = await show({
      tools: [tool("a", 4000), tool("b", 4000), tool("c", 400)],
    });
    expect(cost()).toContain("3 tools, about 2,100 tokens per request.");
    expect(screen.getByTestId("mcp-tool-cost-note").textContent).toContain(
      "more than 2,000 tokens",
    );
    expect(cost()).toContain("Heaviest: a (1,000), b (1,000).");
    await act(async () => {
      store.dispatch(setToolPolicy({ toolName: "c", policy: "disabled" }));
    });
    expect(cost()).toBe("2 of 3 tools on, about 2,000 tokens per request.");
  });

  it("gives the share of a known context window", () => {
    const window = knownWindow({
      contextLength: 20_000,
      contextLengthSource: "provider",
    });
    expect(
      mcpToolCost(server(), [tool("a", 2000)], {}, false, { window })?.line,
    ).toBe(
      "1 tool, about 500 tokens per request (2.5% of a 20,000-token context window).",
    );
    expect(
      knownWindow({ contextLength: 128_000, contextLengthSource: "unknown" }),
    ).toBeUndefined();
  });

  it("reports the tools that tool search holds back apart", async () => {
    const tools = [tool("a", 8000), tool("b", 8000), tool("c", 8000)];
    expect(deferredTools(tools, {}, {}, "off").size).toBe(0);
    expect(deferredTools(tools.slice(0, 1), {}, {}, "auto").size).toBe(0);
    const deferred = deferredTools(tools, {}, {}, "auto");
    expect([...deferred]).toEqual(["b", "c"]);

    const { store } = await show({ tools });
    await act(async () => {
      store.dispatch(
        updateConfig({
          ...store.getState().config.config,
          experimental: { toolSearch: "auto" },
        }),
      );
    });
    expect(cost()).toBe(
      "3 tools, about 2,000 tokens per request. Tool search holds back 2 tools (about 4,000 tokens) until the model asks for them.",
    );
  });

  it("shows nothing for a server without tools", async () => {
    await show({});
    expect(screen.queryByTestId("mcp-tool-cost")).toBeNull();
  });

  it("measures the status's tools, and estimates when there is only a name", () => {
    const listed = [
      {
        name: "a",
        description: "x".repeat(400),
        inputSchema: { type: "object" as const },
      },
    ];
    expect(mcpToolCost(server({ tools: listed }), [], {}, false)?.line).toMatch(
      /^1 tool, about 1\d\d tokens per request\.$/,
    );
    expect(
      mcpToolCost(server({ tools: listed, status: "disabled" }), [], {}, false),
    ).toBeUndefined();
    const bare = { ...tool("a"), function: { name: "a" } } as Tool;
    expect(mcpToolCost(server(), [bare], {}, false)?.line).toBe(
      "1 tool, about 100 to 125 tokens per request.",
    );
  });
});
