import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import {
  PromptListChangedNotificationSchema,
  ResourceListChangedNotificationSchema,
  ToolListChangedNotificationSchema,
} from "@modelcontextprotocol/sdk/types.js";
import type { Readable } from "stream";
import { homedir } from "os";
import { isAbsolute } from "path";
import { fileURLToPath } from "url";

import {
  decodeSecretLocation,
  getTemplateVariables,
} from "@continuedev/config-yaml";
import {
  SSEClientTransport,
  SseError,
} from "@modelcontextprotocol/sdk/client/sse.js";
import {
  listPromptsPaged,
  listResourceTemplatesPaged,
  listResourcesPaged,
  listToolsPaged,
} from "./mcpClientLists";
import { connectModernIfSupported } from "./mcpModernConnect";
import { StdioOutputBuffer } from "./stdioOutput";
import { stdioServerEnv } from "./stdioEnv";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import {
  StreamableHTTPClientTransport,
  StreamableHTTPError,
} from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { WebSocketClientTransport } from "@modelcontextprotocol/sdk/client/websocket.js";
import {
  IDE,
  InternalMcpOptions,
  InternalSseMcpOptions,
  InternalStdioMcpOptions,
  InternalStreamableHttpMcpOptions,
  InternalWebsocketMcpOptions,
  MCPConnectionStatus,
  MCPPrompt,
  MCPResource,
  MCPResourceTemplate,
  MCPServerStatus,
  MCPTool,
} from "../..";
import {
  createWebFetch,
  defaultUseSystemCa,
  getTlsErrorHint,
  needsCustomAgent,
} from "@continuedev/fetch";
import { resolveRelativePathInDir } from "../../util/ideUtils";
import { getEnvPathFromUserShell } from "../../util/shellPath";
import { nodeSupportsSystemCa, withSystemCaNodeOption } from "./stdioSystemCa";
import {
  DEFAULT_OAUTH_CALLBACK_PORT,
  MCPConnectionOauthProvider,
  createSignedInOauthProvider,
  getOauthCallbackUrl,
} from "./MCPOauth";
import { oauthOptionsFromSettings } from "./mcpOauthSettings";
import type { McpPendingApproval } from "../../tools/roleTools";
import { getContinueGlobalPath } from "../../util/paths";
import {
  calledTools,
  pendingApprovalText,
  serverAutoApproves,
  trustedServersFromPolicyFile,
} from "./mcpApprovalHold";
import {
  adoptFromHistory,
  adoptLegacyPin,
  approveTools,
  approveTrustedPending,
  evaluatePins,
  getToolPinStore,
  launchSpec,
  pinKey,
  recordApproval,
  type ApprovalEvents,
} from "./mcpToolPins";
import { listChangeNotice, suspiciousPromptNotice } from "./mcpListNotices";
import { announcePins, announceTrustedApproval } from "./mcpPinNotices";
import { oauthScopeForMcpServer } from "./workspaceMcpPolicy";

/** How long a connection may take when the entry has no `connectionTimeout`. */
export const DEFAULT_MCP_TIMEOUT = 20_000; // 20 seconds

/** What a local server gets from the editor's environment besides PATH and its own `env`. */
export const COMMONS_ENV_VARS = [
  "HOME",
  "USER",
  "USERPROFILE",
  "LOGNAME",
  "USERNAME",
];

/**
 * Did the server answer 401? Looks at the status code the transports expose
 * (and at wrapped causes) rather than the message text, because servers answer
 * with bodies like "invalid_token" or "Invalid or expired token" that never
 * mention 401. The message check stays as a fallback for other transports.
 */
export function isUnauthorizedError(error: unknown): boolean {
  let current: any = error;
  for (let depth = 0; current && depth < 4; depth++) {
    if (
      current instanceof UnauthorizedError ||
      (current instanceof SseError && current.code === 401) ||
      (current instanceof StreamableHTTPError && current.code === 401) ||
      current.code === 401 ||
      current.status === 401 ||
      current.statusCode === 401
    ) {
      return true;
    }
    current = current.cause;
  }
  return (
    error instanceof Error &&
    (error.message.includes("401") || /unauthori[sz]ed/i.test(error.message))
  );
}

export type MCPExtras = {
  ide: IDE;
};

class MCPConnection {
  public client: Client;
  /** The SDK client; `client` points at it except while a stateless server is connected. */
  private legacyClient: Client;
  public abortController: AbortController;
  public status: MCPConnectionStatus = "not-connected";
  public isProtectedResource = false;
  /** A request in the current connection attempt was answered with 401. */
  private sawUnauthorized = false;
  public errors: string[] = [];
  public infos: string[] = [];
  public prompts: MCPPrompt[] = [];
  public tools: MCPTool[] = [];
  /**
   * Tools whose definition changed (or that appeared) since the person
   * approved this server. They ask again at every level, IDGAF included, while
   * the `approve-mcp-tools` check is on. Empty for a
   * server seen for the first time: the normal approval flow handles that.
   */
  public changedTools: Map<
    string,
    { kind: "changed" | "added" | "launch"; summary: string }
  > = new Map();
  /**
   * Tools the person has not approved (TR4): not offered to the model until
   * they are (`approveTools`), unless the `approve-mcp-tools` check is off.
   */
  public pendingTools: Map<string, McpPendingApproval> = new Map();
  /**
   * Told when the tool list or its pin state, or the prompt or resource list,
   * changed after connect.
   */
  public onToolsChanged?: () => void;
  /** Per kind of list: how many refetches started, to drop a stale answer. */
  private listFetches = { prompts: 0, resources: 0 };
  /** The change notices now in `infos`, replaced by the next change. */
  private listNotices = new Map<"prompts" | "resources", string[]>();
  public resources: MCPResource[] = [];
  public resourceTemplates: MCPResourceTemplate[] = [];
  private transport: Transport;
  private connectionPromise: Promise<unknown> | null = null;
  private stdioStderr = new StdioOutputBuffer();
  // The stream the child's stderr is read from, so the failure message can
  // check that it was read to the end.
  private stdioStderrStream: Readable | null = null;
  private stdioEnv: Record<string, string> = {};

  constructor(
    public options: InternalMcpOptions,
    public extras?: MCPExtras,
  ) {
    // Don't construct transport in constructor to avoid blocking
    this.transport = {} as Transport; // Will be set in connectClient

    this.client = new Client(
      {
        name: "continuous-client",
        version: "1.0.0",
      },
      {
        capabilities: {},
      },
    );
    this.legacyClient = this.client;

    this.abortController = new AbortController();

    // `tools/list_changed`: fetch the list again and compare it with the pins,
    // so a definition swapped in mid-session is held to the same rule as one
    // seen at connect.
    this.client.setNotificationHandler(
      ToolListChangedNotificationSchema,
      async () => {
        if (this.status !== "connected") return;
        try {
          const { items, warning } = await listToolsPaged(this.client, {
            signal: this.abortController.signal,
          });
          this.tools = items;
          if (warning) this.infos.push(warning);
          await this.refreshPins();
          this.onToolsChanged?.();
        } catch (e) {
          this.errors.push(
            `Error reloading tools for MCP Server ${this.options.name}: ${e instanceof Error ? e.message : String(e)}`,
          );
        }
      },
    );
    this.client.setNotificationHandler(
      PromptListChangedNotificationSchema,
      () => this.reloadPrompts(),
    );
    this.client.setNotificationHandler(
      ResourceListChangedNotificationSchema,
      () => this.reloadResources(),
    );

    // A folder's server does not start, and does not open a transport, until
    // that folder is trusted. connectClient checks this again.
    if (this.options.projectTrust === "required") {
      this.status = "disabled";
      this.infos.push(
        "Defined by this folder, which is not trusted, so this server was not started.",
      );
    }
  }

  /**
   * `prompts/list_changed`: fetch every page again, say what differs and warn
   * about definitions that read like instructions. The reload that follows
   * fetches each prompt's text again.
   */
  private async reloadPrompts(): Promise<void> {
    if (this.status !== "connected") return;
    const fetch = ++this.listFetches.prompts;
    const { signal } = this.abortController;
    try {
      const { items, warning } = await listPromptsPaged(this.client, {
        signal,
      });
      // A later notification or a reconnect owns the list now
      if (signal.aborted || fetch !== this.listFetches.prompts) return;
      const changed = listChangeNotice<MCPPrompt>(
        this.options.name,
        "prompt",
        this.prompts,
        items,
        (p) => p.name,
      );
      this.prompts = items;
      if (warning) this.addInfoOnce(warning);
      if (changed) {
        this.setListNotices("prompts", [
          changed,
          suspiciousPromptNotice(this.options.name, items),
        ]);
      }
      this.onToolsChanged?.();
    } catch (e) {
      if (signal.aborted) return;
      this.errors.push(
        `Error reloading prompts for MCP Server ${this.options.name}: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  /**
   * `resources/list_changed`: fetch every page of the resources and of the
   * templates again. A list that fails to load keeps what it had.
   */
  private async reloadResources(): Promise<void> {
    if (this.status !== "connected") return;
    const fetch = ++this.listFetches.resources;
    const { signal } = this.abortController;
    const [resources, templates] = await Promise.allSettled([
      listResourcesPaged(this.client, { signal }),
      listResourceTemplatesPaged(this.client, { signal }),
    ]);
    if (signal.aborted || fetch !== this.listFetches.resources) return;

    const notices: (string | undefined)[] = [];
    if (resources.status === "fulfilled") {
      const { items, warning } = resources.value;
      notices.push(
        listChangeNotice<MCPResource>(
          this.options.name,
          "resource",
          this.resources,
          items,
          (r) => r.uri,
        ),
      );
      this.resources = items;
      if (warning) this.addInfoOnce(warning);
    }
    if (templates.status === "fulfilled") {
      const { items, warning } = templates.value;
      notices.push(
        listChangeNotice<MCPResourceTemplate>(
          this.options.name,
          "resource template",
          this.resourceTemplates,
          items,
          (t) => t.uriTemplate,
        ),
      );
      this.resourceTemplates = items;
      if (warning) this.addInfoOnce(warning);
    }
    for (const [what, result] of [
      ["resources", resources],
      ["resource templates", templates],
    ] as const) {
      if (result.status === "rejected") {
        const e = result.reason;
        this.errors.push(
          `Error reloading ${what} for MCP Server ${this.options.name}: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
    }
    if (notices.some(Boolean)) this.setListNotices("resources", notices);
    this.onToolsChanged?.();
  }

  private addInfoOnce(message: string) {
    if (!this.infos.includes(message)) this.infos.push(message);
  }

  /** Replace the last notices of this kind, so repeats do not pile up. */
  private setListNotices(
    kind: "prompts" | "resources",
    notices: (string | undefined)[],
  ) {
    const old = this.listNotices.get(kind) ?? [];
    const next = notices.filter((n): n is string => !!n);
    this.infos = [...this.infos.filter((i) => !old.includes(i)), ...next];
    this.listNotices.set(kind, next);
    for (const n of next) console.warn(n);
  }

  async disconnect(disable = false) {
    this.abortController.abort();
    await this.client.close();
    await this.transport.close();
    this.status = disable ? "disabled" : "not-connected";
  }

  /** Compare the current tools with the pins and set `changedTools`. */
  async refreshPins(): Promise<void> {
    try {
      await adoptLegacyPin(this.options, getToolPinStore());
      // Upgrade: a server someone used before this release stays approved
      if (
        await adoptFromHistory(
          pinKey(this.options),
          { name: this.options.name, id: this.options.id },
          this.tools,
          getToolPinStore(),
          await calledTools(getContinueGlobalPath()),
          launchSpec(this.options),
        )
      ) {
        this.infos.push(
          `MCP server ${this.options.name} was used before this version, so its current tools stay approved. A tool it adds or changes later waits for your approval.`,
        );
      }
      let { flagged, pending } = await evaluatePins(
        pinKey(this.options),
        this.tools,
        getToolPinStore(),
        launchSpec(this.options),
      );
      // TR24: a server the person trusts pins what it lists on sight
      const trustedPinned = await approveTrustedPending(
        pinKey(this.options),
        this.tools,
        getToolPinStore(),
        pending,
        serverAutoApproves(
          this.options,
          trustedServersFromPolicyFile(getContinueGlobalPath()),
        ),
        launchSpec(this.options),
      );
      if (trustedPinned.length) {
        announceTrustedApproval(this.options.name, trustedPinned, this.infos);
        ({ flagged, pending } = await evaluatePins(
          pinKey(this.options),
          this.tools,
          getToolPinStore(),
          launchSpec(this.options),
        ));
      }
      this.changedTools = flagged;
      this.pendingTools = pending;
    } catch (e) {
      // The comparison failed (file system error): no new information.
      this.errors.push(
        `Could not check the saved tool definitions for MCP Server ${this.options.name}: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  /**
   * A call to this tool ran, so it was approved (or the `approve-mcp-tools`
   * check is off).
   * Pins it: a `new` server is pinned whole, a changed server only has this
   * tool's new definition accepted. Reloads the tool flags if that changed
   * anything.
   */
  async recordToolUse(toolName: string): Promise<void> {
    try {
      await adoptLegacyPin(this.options, getToolPinStore());
      const events: ApprovalEvents = {};
      const changed = await recordApproval(
        pinKey(this.options),
        this.tools,
        getToolPinStore(),
        toolName,
        new Date(),
        launchSpec(this.options),
        events,
      );
      if (!changed) return;
      announcePins(this.options.name, events, this.infos);
      const before = this.changedTools.size;
      await this.refreshPins();
      if (this.changedTools.size !== before) this.onToolsChanged?.();
    } catch (e) {
      console.error("Could not save the MCP tool pin", e);
    }
  }

  /**
   * What a stdio server has written to stderr since it was last started,
   * bounded by `StdioOutputBuffer` and masked with the server's own
   * environment. Empty for a remote server. The add wizard's probe reads it.
   */
  getCapturedStderr(): string {
    return this.stdioStderr.isEmpty
      ? ""
      : this.stdioStderr.render(this.stdioEnv);
  }

  /**
   * The person approved these tools (or all of them): pin them and tell the
   * manager, which reloads the config. The new tool list then goes through
   * the warm-cache hold like any other change (core/tools/toolListHold.ts).
   */
  async approveTools(names: readonly string[] | "all"): Promise<string[]> {
    const pinned = await approveTools(
      pinKey(this.options),
      this.tools,
      getToolPinStore(),
      names,
      new Date(),
      launchSpec(this.options),
    );
    await this.refreshPins();
    if (pinned.length) this.onToolsChanged?.();
    return pinned;
  }

  /** What the server card shows while tools wait for approval. */
  pendingApprovalNotice(): string | undefined {
    return pendingApprovalText(this.options.name, this.pendingTools);
  }

  getStatus(): MCPServerStatus {
    return {
      ...this.options,
      errors: this.errors,
      infos: this.infos,
      prompts: this.prompts,
      resources: this.resources,
      resourceTemplates: this.resourceTemplates,
      tools: this.tools,
      status: this.status,
      isProtectedResource: this.isProtectedResource,
    };
  }

  async connectClient(forceRefresh: boolean, externalSignal: AbortSignal) {
    if (this.options.projectTrust === "required") {
      this.status = "disabled";
      return;
    }
    if (this.status === "disabled") {
      return;
    }
    if (!forceRefresh) {
      // Already connected
      if (this.status === "connected") {
        return;
      }

      // Connection is already in progress; wait for it to complete
      if (this.connectionPromise) {
        await this.connectionPromise;
        return;
      }
    }

    this.status = "connecting";
    this.tools = [];
    this.changedTools = new Map();
    this.pendingTools = new Map();
    this.prompts = [];
    this.resources = [];
    this.resourceTemplates = [];
    this.errors = [];
    this.infos = [];
    this.stdioStderr = new StdioOutputBuffer();
    this.stdioStderrStream = null;

    this.abortController.abort();
    this.abortController = new AbortController();

    // Reconnecting (Refresh, or after signing in) must not leave the previous
    // transport attached: the SDK refuses a second connect() otherwise.
    try {
      await this.client.close();
    } catch {
      // nothing to close, or it was already closed
    }
    // A previous stateless connection is replaced by the SDK client; the
    // negotiation below decides again.
    this.client = this.legacyClient;

    this.sawUnauthorized = false;
    // OAuth for SSE and streamable-http: if the user has signed in, hand the
    // SDK a provider so it sends the token and refreshes it when it expires.
    const authProvider = await this.getAuthProvider();

    const vars = getTemplateVariables(JSON.stringify(this.options));
    const unrendered = vars.map((v) => {
      const stripped = v.replace("secrets.", "");
      try {
        return decodeSecretLocation(stripped).secretName;
      } catch {
        return stripped;
      }
    });

    if (unrendered.length > 0) {
      this.errors.push(
        `${this.options.name} MCP Server has unresolved secrets: ${unrendered.join(", ")}.
Set each one in ~/.continuous/.env, <workspace>/.continuous/.env or <workspace>/.env (NAME=value), or as an environment variable.`,
      );
    }

    this.connectionPromise = Promise.race([
      // If aborted by a refresh or other, cancel and don't do anything
      new Promise((resolve) => {
        externalSignal.addEventListener("abort", () => {
          resolve(undefined);
        });
      }),
      new Promise((resolve) => {
        this.abortController.signal.addEventListener("abort", () => {
          resolve(undefined);
        });
      }),
      (async () => {
        const timeoutController = new AbortController();
        const connectionTimeout = setTimeout(
          () => timeoutController.abort(),
          this.options.timeout ?? DEFAULT_MCP_TIMEOUT,
        );

        try {
          await Promise.race([
            new Promise((_, reject) => {
              timeoutController.signal.addEventListener("abort", () => {
                reject(new Error("Connection timed out"));
              });
            }),
            (async () => {
              if ("command" in this.options) {
                // STDIO: no need to check type, just if command is present
                const transport = await this.constructStdioTransport(
                  this.options,
                );
                try {
                  await this.client.connect(transport, {});
                  this.transport = transport;
                } catch (error) {
                  // Allow the case where for whatever reason is already connected
                  if (
                    error instanceof Error &&
                    error.message.startsWith(
                      "StdioClientTransport already started",
                    )
                  ) {
                    await this.client.close();
                    await this.client.connect(transport);
                    this.transport = transport;
                  } else {
                    throw error;
                  }
                }
              } else if (await this.connectStateless(authProvider)) {
                // Revision 2026-07-28: no handshake and no transport to open.
              } else {
                // SSE/HTTP: if type isn't explicit: try http and fall back to sse
                if (this.options.type === "sse") {
                  const transport = this.constructSseTransport(
                    this.options,
                    authProvider,
                  );
                  await this.client.connect(transport, {});
                  this.transport = transport;
                } else if (this.options.type === "streamable-http") {
                  const transport = this.constructHttpTransport(
                    this.options,
                    authProvider,
                  );
                  await this.client.connect(transport, {});
                  this.transport = transport;
                } else if (this.options.type === "websocket") {
                  const transport = this.constructWebsocketTransport(
                    this.options,
                  );
                  await this.client.connect(transport, {});
                  this.transport = transport;
                } else if (this.options.type) {
                  throw new Error(
                    `Unsupported transport type: ${this.options.type}`,
                  );
                } else {
                  try {
                    const transport = this.constructHttpTransport(
                      {
                        ...this.options,
                        type: "streamable-http",
                      },
                      authProvider,
                    );
                    await this.client.connect(transport, {});
                    this.transport = transport;
                  } catch (httpError) {
                    // Remember a 401 from the first attempt: the final error
                    // below is a plain Error that no longer carries the status.
                    if (isUnauthorizedError(httpError)) {
                      this.sawUnauthorized = true;
                    }
                    try {
                      const transport = this.constructSseTransport(
                        {
                          ...this.options,
                          type: "sse",
                        },
                        authProvider,
                      );
                      await this.client.connect(transport, {});
                      this.transport = transport;
                    } catch (e) {
                      if (isUnauthorizedError(e)) {
                        this.sawUnauthorized = true;
                      }
                      throw new Error(
                        `MCP config with URL and no type specified failed both SSE and HTTP connection: ${e instanceof Error ? e.message : String(e)}`,
                      );
                    }
                  }
                }
              }

              // TODO register server notification handlers
              // this.client.transport?.onmessage(msg => console.log())
              // this.client.setNotificationHandler(, notification => {
              //   console.log(notification)
              // })
              const capabilities = this.client.getServerCapabilities();

              // Resources <—> Context Provider
              if (capabilities?.resources) {
                try {
                  const { items, warning } = await listResourcesPaged(
                    this.client,
                    { signal: timeoutController.signal },
                  );
                  this.resources = items;
                  if (warning) this.infos.push(warning);
                } catch (e) {
                  let errorMessage = `Error loading resources for MCP Server ${this.options.name}`;
                  if (e instanceof Error) {
                    errorMessage += `: ${e.message}`;
                  }
                  this.errors.push(errorMessage);
                }

                // Resource templates
                try {
                  const { items, warning } = await listResourceTemplatesPaged(
                    this.client,
                    { signal: timeoutController.signal },
                  );
                  this.resourceTemplates = items;
                  if (warning) this.infos.push(warning);
                } catch (e) {
                  let errorMessage = `Error loading resource templates for MCP Server ${this.options.name}`;
                  if (e instanceof Error) {
                    errorMessage += `: ${e.message}`;
                  }
                  this.errors.push(errorMessage);
                }
              }

              // Tools <—> Tools
              if (capabilities?.tools) {
                try {
                  const { items, warning } = await listToolsPaged(this.client, {
                    signal: timeoutController.signal,
                  });
                  this.tools = items;
                  if (warning) this.infos.push(warning);
                  await this.refreshPins();
                } catch (e) {
                  let errorMessage = `Error loading tools for MCP Server ${this.options.name}`;
                  if (e instanceof Error) {
                    errorMessage += `: ${e.message}`;
                  }
                  this.errors.push(errorMessage);
                }
              }

              // Prompts <—> Slash commands
              if (capabilities?.prompts) {
                try {
                  const { items, warning } = await listPromptsPaged(
                    this.client,
                    {
                      signal: timeoutController.signal,
                    },
                  );
                  this.prompts = items;
                  if (warning) this.infos.push(warning);
                } catch (e) {
                  let errorMessage = `Error loading prompts for MCP Server ${this.options.name}`;
                  if (e instanceof Error) {
                    errorMessage += `: ${e.message}`;
                  }
                  this.errors.push(errorMessage);
                }
              }

              this.status = "connected";
            })(),
          ]);
        } catch (error) {
          // Otherwise it's a connection error
          let errorMessage = `Failed to connect to "${this.options.name}"\n`;
          if (error instanceof Error) {
            const msg = error.message.toLowerCase();
            if (msg.includes("spawn") && msg.includes("enoent")) {
              const command = msg.split(" ")[1];
              errorMessage += `Error: command "${command}" not found. To use this MCP server, install the ${command} CLI.`;
              if (["uv", "uvx"].includes(command)) {
                this.infos.push(
                  "Please install uv by following the installation guide: https://docs.astral.sh/uv/getting-started/installation/",
                );
              }
              if (["node", "npx"].includes(command)) {
                this.infos.push(
                  "Please install npx by following the installation guide: https://docs.npmjs.com/downloading-and-installing-node-js-and-npm",
                );
              }
            } else {
              errorMessage += "Error: " + error.message;
            }
          }

          const tlsHint = getTlsErrorHint(error);
          if (tlsHint) {
            errorMessage += `\n\n${tlsHint}`;
          }

          if (this.sawUnauthorized || isUnauthorizedError(error)) {
            this.isProtectedResource = true;
            this.infos.push(this.signInGuidance(!!authProvider));
          }

          // Include stderr if the stdio server wrote any. Capped, and masked
          // with the shared secret scanner. stdout is the protocol channel
          // and is not captured.
          const stderrStream = this.stdioStderrStream;
          if (
            stderrStream &&
            !stderrStream.readableEnded &&
            !stderrStream.destroyed
          ) {
            // The transport closes on the child's "close" event, which Node
            // emits after the child's stdio has reached end of file, so a
            // child that exited has normally been read to the end already.
            // This covers the hop through the transport's own stream. A child
            // that is still running (a timeout) never ends its stderr, hence
            // the cap.
            let timer: ReturnType<typeof setTimeout> | undefined;
            await Promise.race([
              new Promise<void>((resolve) => {
                stderrStream.once("end", resolve);
                stderrStream.once("close", resolve);
              }),
              new Promise<void>((resolve) => {
                timer = setTimeout(resolve, 250);
              }),
            ]);
            clearTimeout(timer);
          }
          // By its command, not its `type`: a config that writes only
          // `command:` has no type, and is the usual way to write one
          if ("command" in this.options && !this.stdioStderr.isEmpty) {
            errorMessage += `\n\nProcess output:\nSTDERR:\n${this.stdioStderr.render(this.stdioEnv)}`;
          }

          this.status = "error";
          this.errors.push(errorMessage);
        } finally {
          this.connectionPromise = null;
          clearTimeout(connectionTimeout);
        }
      })(),
    ]);

    await this.connectionPromise;
  }

  /** Where OAuth settings for this server live, if it is a remote one. */
  private get oauthSettings() {
    return "oauth" in this.options ? this.options.oauth : undefined;
  }

  /**
   * Provider for servers the user has signed in to. Undefined when there is no
   * stored sign-in (or no IDE to talk to), so a first connection never starts
   * OAuth on its own.
   */
  private async getAuthProvider(): Promise<
    MCPConnectionOauthProvider | undefined
  > {
    if (
      !("url" in this.options) ||
      this.options.type === "websocket" ||
      !this.extras?.ide
    ) {
      return undefined;
    }
    let workspaceDirs: string[] = [];
    try {
      workspaceDirs = await this.extras.ide.getWorkspaceDirs();
    } catch {
      workspaceDirs = [];
    }
    const decision = oauthScopeForMcpServer(this.options, workspaceDirs);
    if (!decision.sendStoredToken) {
      this.infos.push("A saved sign-in is not sent to this folder's server.");
      return undefined;
    }
    const provider = await createSignedInOauthProvider(
      this.options.url,
      this.extras.ide,
      {
        ...oauthOptionsFromSettings(this.oauthSettings),
        oauthScope: decision.scope,
      },
    );
    if (provider) {
      this.isProtectedResource = true;
    }
    return provider;
  }

  private signInGuidance(hadSignIn: boolean): string {
    const callback = getOauthCallbackUrl(
      this.oauthSettings?.callbackPort ?? DEFAULT_OAUTH_CALLBACK_PORT,
      this.oauthSettings?.redirectHost,
    );
    return hadSignIn
      ? `Your sign-in to ${this.options.name} has expired or was revoked. Use Sign in to authenticate again. (OAuth callback: ${callback})`
      : `${this.options.name} requires sign-in. Use Sign in to authenticate. (OAuth callback: ${callback})`;
  }

  /**
   * Resolves the current working directory of the current workspace.
   * @param cwd The cwd parameter provided by user.
   * @returns Current working directory (user-provided cwd or workspace root).
   */
  private async resolveCwd(cwd?: string) {
    if (!cwd) {
      return this.resolveWorkspaceCwd(undefined);
    }

    if (cwd.startsWith("file://")) {
      return fileURLToPath(cwd);
    }

    // Return cwd if cwd is an absolute path. A drive path is one on Windows;
    // looking it up inside the workspace found nothing and the setting was
    // dropped without a word.
    if (cwd.charAt(0) === "/" || isAbsolute(cwd)) {
      return cwd;
    }

    return this.resolveWorkspaceCwd(cwd);
  }

  private async resolveWorkspaceCwd(cwd: string | undefined) {
    const IDE = this.extras?.ide;
    if (IDE) {
      const target = cwd ?? ".";
      const resolved = await resolveRelativePathInDir(target, IDE);
      if (resolved) {
        if (resolved.startsWith("file://")) {
          return fileURLToPath(resolved);
        }
        // Remote URIs (e.g. vscode-remote://ssh-remote+host/path) cannot be
        // used as a local cwd for child_process.spawn(). When the extension
        // runs in the Local Extension Host on Windows while connected to a
        // remote workspace, fall back to the user's home directory.
        if (resolved.includes("://")) {
          return homedir();
        }
        return resolved;
      }
      return resolved;
    }
    return cwd;
  }

  private constructWebsocketTransport(
    options: InternalWebsocketMcpOptions,
  ): WebSocketClientTransport {
    return new WebSocketClientTransport(new URL(options.url));
  }

  /**
   * A `fetch` that applies this server's `requestOptions` (proxy, CA bundle,
   * the OS certificate store, client certificate, `verifySsl`), or undefined
   * when the SDK's own networking is fine. Also used for OAuth discovery,
   * registration, token requests and sign-in.
   */
  getFetch(): ReturnType<typeof createWebFetch> | undefined {
    if (!("url" in this.options) || this.options.type === "websocket") {
      return undefined;
    }
    const requestOptions = this.options.requestOptions;
    if (
      !needsCustomAgent(this.options.url, requestOptions, defaultUseSystemCa())
    ) {
      return undefined;
    }
    return createWebFetch(requestOptions);
  }

  private constructSseTransport(
    options: InternalSseMcpOptions,
    authProvider?: MCPConnectionOauthProvider,
  ): SSEClientTransport {
    // Merge apiKey into headers if provided
    const headers = {
      ...options.requestOptions?.headers,
      ...(options.apiKey && { Authorization: `Bearer ${options.apiKey}` }),
    };

    return new SSEClientTransport(new URL(options.url), {
      authProvider,
      fetch: this.getFetch(),
      requestInit: {
        headers,
      },
    });
  }

  /**
   * Ask an HTTP server for `server/discover`. True when it speaks revision
   * 2026-07-28 and `client` now is the stateless client; false leaves
   * everything to the classic handshake.
   */
  private async connectStateless(
    authProvider?: MCPConnectionOauthProvider,
  ): Promise<boolean> {
    const o = this.options;
    if (
      !("url" in o) ||
      !(o.type === undefined || o.type === "streamable-http")
    ) {
      return false;
    }
    const modern = await connectModernIfSupported({
      url: o.url,
      clientInfo: { name: "continuous-client", version: "1.0.0" },
      headers: {
        ...o.requestOptions?.headers,
        ...(o.apiKey && { Authorization: `Bearer ${o.apiKey}` }),
      },
      accessToken: async () => (await authProvider?.tokens())?.access_token,
      fetch: this.getFetch(),
    });
    if (!modern) return false;
    this.client = modern as unknown as Client;
    this.transport = { close: async () => {} } as Transport;
    return true;
  }

  private constructHttpTransport(
    options: InternalStreamableHttpMcpOptions,
    authProvider?: MCPConnectionOauthProvider,
  ): StreamableHTTPClientTransport {
    const { url, requestOptions } = options;

    // Merge apiKey into headers if provided
    const headers = {
      ...requestOptions?.headers,
      ...(options.apiKey && { Authorization: `Bearer ${options.apiKey}` }),
    };

    return new StreamableHTTPClientTransport(new URL(url), {
      authProvider,
      fetch: this.getFetch(),
      requestInit: {
        headers,
      },
    });
  }

  private async constructStdioTransport(
    options: InternalStdioMcpOptions,
  ): Promise<StdioClientTransport> {
    // First: a relative `envFile` is looked up from the working directory
    const cwd = await this.resolveCwd(options.cwd);
    let env = stdioServerEnv(options, { cwd, commonNames: COMMONS_ENV_VARS });

    if (process.env.PATH !== undefined) {
      // Set the initial PATH from process.env
      env.PATH = process.env.PATH;

      // For non-Windows platforms or WSL remotes, try to get the PATH from user shell
      const ideInfo = await this.extras?.ide?.getIdeInfo();
      const isWindowsHostWithWslRemote =
        process.platform === "win32" && ideInfo?.remoteName === "wsl";
      if (process.platform !== "win32" || isWindowsHostWithWslRemote) {
        try {
          const shellEnvPath = await getEnvPathFromUserShell(
            ideInfo?.remoteName,
          );
          if (shellEnvPath && shellEnvPath !== process.env.PATH) {
            env.PATH = shellEnvPath;
          }
        } catch (err) {
          console.error("Error getting PATH:", err);
        }
      }
    }

    // Node-based servers (npx ...) should trust the OS certificate store too,
    // as Continue does, or they fail behind a TLS-inspecting proxy. Only when
    // enabled (default on for Windows and macOS) and the node on PATH
    // understands the flag.
    const useSystemCa =
      options.requestOptions?.useSystemCa ?? defaultUseSystemCa();
    env = withSystemCaNodeOption(
      env,
      useSystemCa,
      useSystemCa ? await nodeSupportsSystemCa(env) : false,
    );

    // The command and its arguments go to the transport untouched. On Windows
    // the transport spawns through cross-spawn, which finds `.cmd` shims
    // (npx, npm, pnpm, yarn, bunx and the rest) on PATH and escapes each
    // argument for cmd.exe itself. Wrapping the command as `cmd.exe /c ...`
    // here made cmd interpret `& | ^ % < >` in arguments, because Node's
    // argv quoting is not cmd quoting.
    const command = options.command;
    const args = options.args || [];

    const transport = new StdioClientTransport({
      command,
      args,
      env,
      cwd,
      stderr: "pipe",
    });

    // Capture stdio output for better error reporting
    this.stdioEnv = env;
    const stderrStream = transport.stderr as Readable | null;
    this.stdioStderrStream = stderrStream;
    stderrStream?.on("data", (data: Buffer) => {
      this.stdioStderr.append(data.toString());
    });

    return transport;
  }

  /** The PATH a local server was started with; undefined before a start. */
  getStdioPath(): string | undefined {
    return this.stdioEnv.PATH;
  }

  async getResource(uri: string) {
    return await this.client.readResource(
      { uri },
      {
        timeout: this.options.timeout,
      },
    );
  }
}

export default MCPConnection;
