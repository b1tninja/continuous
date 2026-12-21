import type { AssistantUnrolled as AssistantConfig } from "@continuedev/config-yaml";
import { decodeFQSN, getTemplateVariables } from "@continuedev/config-yaml";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { mcpCallReady } from "core/context/mcp/mcpCallReady.js";
import { countMcpCall, McpHealthRecorder } from "core/context/mcp/mcpHealth.js";
import { connectModernIfSupported } from "core/context/mcp/mcpModernConnect.js";
import type { McpPendingApproval } from "core/tools/roleTools.js";

import { getErrorString } from "../util/error.js";
import { logger } from "../util/logger.js";
import { registerCliElicitation } from "../util/mcpElicitationAsker.js";

import { BaseService, ServiceWithDependencies } from "./BaseService.js";
import {
  approveConnectionTools,
  listPendingTools,
  pendingNotice,
  recordConnectionPins,
  refreshConnectionPins,
  type PendingMcpTool,
} from "./mcpApproval.js";
import {
  connectTimeoutMs,
  McpConnectTimeoutError,
  withTimeout,
} from "./mcpDeadlines.js";
import {
  attachListChangeHandlers,
  loadList,
  type ListRunner,
} from "./mcpListRefresh.js";
import {
  activeHold,
  holdLists,
  offeredLists,
  recorderOf,
  setConnectionStatus,
  type HeldLists,
} from "./mcpReconnectHold.js";
import {
  mcpRemoteArgs,
  mcpRemoteDecision,
  mcpRemoteFallbackAllowed,
  mcpRemoteRunningWarning,
  McpSignInNotAllowedError,
  signInWarnings,
} from "./mcpRemoteFallback.js";
import {
  callToolPausingForForms,
  enableElicitationLogged,
} from "./mcpToolCall.js";
import {
  constructHttpTransport,
  constructSseTransport,
  constructStdioTransport,
} from "./mcpTransports.js";
import { isAuthError, modernProbeHeaders } from "./mcpUtils.js";
import { serviceContainer } from "./ServiceContainer.js";
import {
  MCPConnectionInfo,
  MCPServerConfig,
  MCPServiceState,
  SERVICE_NAMES,
} from "./types.js";

interface ServerConnection extends MCPConnectionInfo {
  client: Client | null;
  /** Tools that must ask again: a changed definition, or a changed launch definition */
  pinChanges?: Map<
    string,
    { kind: "changed" | "added" | "launch"; summary: string }
  >;
  /** Tools the person has not approved (TR4): not offered until they are */
  pendingTools?: Map<string, McpPendingApproval>;
  /** What it offered when last connected, while the hold runs (mcpReconnectHold.ts) */
  held?: HeldLists;
  /** Its counts; handed to the connection that replaces this one */
  recorder?: McpHealthRecorder;
  /** Closed on purpose: its close is not a server that went away */
  closing?: boolean;
}

/** The error of a connected server that went away */
export const MCP_SERVER_STOPPED = "The server stopped.";

export type { PendingMcpTool };

export const EMPTY_MCP_STATE: MCPServiceState = {
  mcpService: null,
  connections: [],
  tools: [],
  prompts: [],
};

export class MCPService
  extends BaseService<MCPServiceState>
  implements ServiceWithDependencies
{
  private connections: Map<string, ServerConnection> = new Map();
  /**
   * Whether this run is unattended (headless, a Loop worker): its first call
   * to a server that was never approved pins only that tool, since the person
   * approved it by listing it (`background.mcpTools`), not the whole server.
   */
  public isUnattended: () => boolean = () => false;
  private assistant: AssistantConfig | null = null;
  private isShuttingDown = false;
  private isHeadless: boolean | undefined;
  private apiKeyCache: Map<string, string> = new Map();

  getDependencies(): string[] {
    return [SERVICE_NAMES.CONFIG, SERVICE_NAMES.AUTH];
  }
  constructor() {
    super("MCPService", {
      ...EMPTY_MCP_STATE,
    });

    // Register shutdown handler
    process.on("exit", () => this.cleanup());
    process.on("SIGINT", () => this.cleanup());
    process.on("SIGTERM", () => this.cleanup());
  }

  /**
   * Initialize the MCP service
   */
  async doInitialize(
    assistant: AssistantConfig,
    hasAgentFile: boolean,
    isHeadless: boolean | undefined,
  ): Promise<MCPServiceState> {
    this.isHeadless = isHeadless;

    registerCliElicitation(() => !!this.isHeadless);

    // A reload of the config: a server that is still in it keeps offering
    // what it had while it connects again (mcpReconnectHold.ts)
    await this.shutdownConnections(true);

    this.assistant = assistant;
    const previous = new Map(this.connections);
    this.connections.clear();

    const connectionPromises = assistant.mcpServers?.map(async (config) => {
      if (config) {
        return await this.connectServer(config, previous.get(config.name));
      }
    });

    const connectionInit = Promise.all(connectionPromises ?? []);
    if (isHeadless || hasAgentFile) {
      await connectionInit;

      if (isHeadless) {
        // With headless or agent, throw error if any MCP server failed to connect
        const failedConnections = Array.from(this.connections.values()).filter(
          (c) => c.status === "error",
        );
        if (failedConnections.length > 0) {
          const errorMessages = failedConnections.map(
            (c) => `${c.config?.name}: ${c.error}`,
          );
          throw new Error(
            `MCP server(s) failed to load:\n${errorMessages.join("\n")}`,
          );
        }
      }
    } else {
      this.updateState();
    }

    return this.currentState;
  }

  /**
   * Update internal state based on current connections
   */
  private updateState() {
    const now = Date.now();
    const live = Array.from(this.connections.values());
    const connections = this.connectionInfos(now);
    // What the next request is offered: a server inside its hold counts with
    // the lists it had, so a reconnect does not change the tool list
    const tools = live.flatMap((s) =>
      (offeredLists(s, now)?.tools ?? []).map((tool) => ({
        ...tool,
        serverName: s.config?.name,
      })),
    );
    const prompts = live.flatMap((s) => offeredLists(s, now)?.prompts ?? []);

    const newState: MCPServiceState = {
      mcpService: this,
      connections,
      tools,
      prompts,
    };
    this.setState(newState);
    serviceContainer.set(SERVICE_NAMES.MCP, newState);
  }

  /** Each connection as the state publishes it, with its counts of now. */
  private connectionInfos(now: number = Date.now()): MCPConnectionInfo[] {
    return Array.from(this.connections.values()).map((connection) => {
      const {
        client: _,
        held,
        recorder: _r,
        closing: _c,
        ...rest
      } = connection;
      return {
        ...rest,
        health: recorderOf(connection).snapshot(
          rest.status !== "connected" && held && held.until > now
            ? held.until
            : undefined,
        ),
      };
    });
  }

  /**
   * Get current MCP service state. The counts are read now: a call that ran
   * moves them without publishing a new state, which would only be noise.
   */
  getState(): MCPServiceState {
    return { ...this.currentState, connections: this.connectionInfos() };
  }

  /**
   * Get overall status for UI indicator
   */
  getOverallStatus(): {
    status: "idle" | "connecting" | "connected" | "error";
    hasWarnings: boolean;
  } {
    const connections = Array.from(this.connections.values());
    const hasWarnings = connections.some((c) => c.warnings.length > 0);

    if (
      connections.some(
        (c) => c.status === "connecting" || c.status === "reconnecting",
      )
    ) {
      return { status: "connecting", hasWarnings };
    }
    if (connections.some((c) => c.status === "error")) {
      return { status: "error", hasWarnings };
    }
    if (connections.some((c) => c.status === "connected")) {
      return { status: "connected", hasWarnings };
    }

    return { status: "idle", hasWarnings };
  }

  /**
   * Generic wrapper for client operations that handles 401 errors with token refresh
   * Only applies to SSE/HTTP connections, not stdio
   */
  private async withTokenRefresh<T>(
    serverName: string,
    operation: () => Promise<T>,
  ): Promise<T> {
    const connection = this.connections.get(serverName);
    if (!connection) {
      throw new Error(`Connection ${serverName} not found`);
    }

    const serverConfig = connection.config;
    if (!serverConfig || "command" in serverConfig) {
      // For stdio connections, just execute normally (no token refresh possible)
      return await operation();
    }

    // No auth/token refresh available - just execute the operation directly
    return await operation();
  }

  /** Runs an operation on a server's current client (see mcpListRefresh.ts). */
  private listRunner(serverName: string): ListRunner {
    return (operation) =>
      this.withTokenRefresh(serverName, async () => {
        const client = this.connections.get(serverName)?.client;
        if (!client) throw new Error(`Client for ${serverName} not available`);
        return operation(client as never);
      });
  }

  /**
   * The server says its tools or prompts changed: read them again, so the next
   * request offers the new set (through the warm-cache hold).
   */
  private watchListChanges(client: Client, connection: ServerConnection) {
    const name = connection.config?.name ?? "";
    const reload = (kind: "tools" | "prompts") => async () => {
      // Not while connecting (the first read follows), and not for a connection
      // that has been replaced or stopped
      if (
        connection.status !== "connected" ||
        this.connections.get(name) !== connection
      ) {
        return;
      }
      const before = kind === "tools" ? JSON.stringify(connection.tools) : "";
      await loadList(kind, connection, this.listRunner(name), "reload");
      if (kind === "tools") {
        await this.refreshPins(connection);
        // Counted, with whether the list the model is offered changed
        recorderOf(connection).toolListChanged(
          JSON.stringify(connection.tools) !== before,
        );
      }
      this.updateState();
    };
    attachListChangeHandlers(client as never, {
      onTools: reload("tools"),
      onPrompts: reload("prompts"),
    });
  }

  /** The pin options of a connection: its config as the core pin code reads it. */
  private pinOptions(connection: ServerConnection) {
    return connection.config as never;
  }

  /** Compare a server's tools and launch definition with what was approved. */
  public async refreshPins(connection: ServerConnection): Promise<void> {
    await refreshConnectionPins(connection, this.pinOptions(connection));
  }

  /**
   * A call ran, so it was approved (or the approve-mcp-tools check is off):
   * pin it. The
   * first call to a server pins all of its tools (only the called one in an
   * unattended run), and a changed launch definition is accepted here; both
   * are announced.
   */
  public async recordPins(
    connection: ServerConnection,
    toolName: string,
  ): Promise<void> {
    await recordConnectionPins(
      connection,
      this.pinOptions(connection),
      toolName,
      this.isUnattended(),
    );
  }

  /** Whether this tool waits for the person's approval (TR4), and why. */
  public getPendingApproval(
    serverName: string,
    toolName: string,
  ): McpPendingApproval | undefined {
    return this.marks(serverName)?.pendingTools?.get(toolName);
  }

  /**
   * The approval marks of a server's tools: the ones it had when last
   * connected while its hold runs, so a tool waiting for approval is not
   * offered because a reconnect has not read the list yet.
   */
  private marks(serverName: string) {
    const connection = this.connections.get(serverName);
    return connection && (offeredLists(connection) ?? connection);
  }

  /** Every tool waiting for approval, by server. */
  public listPendingApproval(): PendingMcpTool[] {
    return listPendingTools(this.connections as never);
  }

  /** The `/mcp` line for a server with tools waiting, or undefined. */
  public pendingApprovalNotice(serverName: string): string | undefined {
    return pendingNotice(serverName, this.connections.get(serverName) as never);
  }

  /**
   * The person approved these tools (`/mcp approve`): pin their current
   * definitions. The next request's tool list then includes them, through the
   * warm-cache hold like any other change (src/tools/toolListHold.ts).
   */
  public async approveTools(
    serverName: string,
    names: readonly string[] | "all",
  ): Promise<string[]> {
    const connection = this.connections.get(serverName);
    if (!connection) throw new Error(`No MCP server named ${serverName}`);
    const pinned = await approveConnectionTools(
      connection as never,
      this.pinOptions(connection),
      names,
    );
    await this.refreshPins(connection);
    return pinned;
  }

  /** What the policy needs to know before it lets a call to this tool run. */
  public getPinChange(serverName: string, toolName: string) {
    return this.marks(serverName)?.pinChanges?.get(toolName);
  }

  /**
   * Run a tool of one server. With `serverName` the call goes to that server
   * and no other. Without it the name must belong to exactly one connected
   * server: when two offer it the call is refused, because running "whichever
   * connected first" is how an approval card and the executed server differ.
   */
  public async runTool(
    name: string,
    args: Record<string, any>,
    serverName?: string,
  ) {
    const owners = [...this.connections.values()].filter(
      (c) =>
        (serverName === undefined || c.config?.name === serverName) &&
        (offeredLists(c)?.tools ?? []).some((t) => t.name === name),
    );
    if (owners.length > 1) {
      throw new Error(
        `Tool ${name} is offered by more than one MCP server (${owners
          .map((c) => c.config?.name)
          .join(", ")}); refusing to guess which one to run`,
      );
    }
    const [owner] = owners;
    if (owner) {
      const ownerName = owner.config!.name;
      // Its server is connecting again: wait for it, within a bound, and
      // answer with the server's name and state if it does not come back
      // (core/context/mcp/mcpCallReady.ts, as in the editor)
      await mcpCallReady(this.readiness(ownerName), name);
      return await this.withTokenRefresh(ownerName, async () => {
        const conn = this.connections.get(ownerName);
        if (!conn?.client) {
          throw new Error(`Client for ${ownerName} not available`);
        }
        const client = conn.client;
        // Counted: that it ran, how it ended, how long it took. Never the
        // arguments or the result (core/context/mcp/mcpHealth.ts)
        const result = await countMcpCall(
          recorderOf(conn),
          () =>
            callToolPausingForForms(
              client,
              ownerName,
              name,
              args,
              conn.config ?? {},
            ),
          (answer) => (answer as { isError?: unknown })?.isError === true,
        );
        await this.recordPins(conn, name);
        return result;
      });
    }
    throw new Error(`Tool ${name} not found`);
  }

  /**
   * A server as mcpCallReady reads it. By name, because a restart replaces
   * the connection object while the call waits.
   */
  private readiness(serverName: string) {
    const current = () => this.connections.get(serverName);
    const connecting = (status?: string) =>
      status === "connecting" || status === "reconnecting";
    return {
      get status() {
        const c = current();
        // Connected, but its client is not there yet: still connecting
        return c?.status === "connected" && !c.client
          ? "reconnecting"
          : (c?.status ?? "idle");
      },
      options: { name: serverName },
      get errors() {
        const error = current()?.error;
        return error ? [error] : [];
      },
      get health() {
        const c = current();
        return c && recorderOf(c);
      },
      async waitUntilConnected(ms: number) {
        const end = Date.now() + ms;
        for (;;) {
          const c = current();
          if (c?.status === "connected" && c.client) return true;
          if (!connecting(c?.status) && c?.status !== "connected") return false;
          if (Date.now() >= end) return false;
          await new Promise((resolve) => setTimeout(resolve, 200));
        }
      },
    };
  }

  /**
   * Restart all servers
   */
  public async restartAllServers(): Promise<void> {
    if (!this.assistant) return;

    await this.shutdownConnections(true);
    await this.initialize(this.assistant);
  }

  /**
   * Restart a specific server
   */
  public async restartServer(serverName: string): Promise<void> {
    if (!this.assistant || !this.assistant.mcpServers) return;

    const serverConfig = this.assistant.mcpServers.find(
      (s, index) => s && (s.name || `server-${index}`) === serverName,
    );

    if (!serverConfig) {
      throw new Error(`Server ${serverName} not found in configuration`);
    }

    const existingConnection = this.connections.get(serverName);
    if (existingConnection) {
      if (existingConnection.status === "connected") {
        // Its tools stay offered while it comes back (mcpReconnectHold.ts)
        await this.shutdownConnection(existingConnection, true);
      }
      this.connections.delete(serverName);
    }
    await this.connectServer(serverConfig, existingConnection);
  }

  /**
   * Connect a server. `previous` is the connection this one replaces (a
   * restart, a config reload): its counts go on, and what it offered stays
   * offered until this one has read its lists or the hold ends.
   */
  private async connectServer(
    serverConfig: MCPServerConfig,
    previous?: ServerConnection,
  ) {
    const recorder = previous?.recorder ?? new McpHealthRecorder();
    const connection: ServerConnection = {
      config: serverConfig,
      client: null,
      prompts: [],
      tools: [],
      status: "idle",
      warnings: [],
      recorder,
      held: previous && activeHold(previous),
    };
    setConnectionStatus(
      connection,
      recorder.snapshot().connects > 0 ? "reconnecting" : "connecting",
    );
    const serverName = serverConfig.name;
    this.connections.set(serverName, connection);
    this.updateState();
    this.noticeHoldEnd(connection);

    const vars = getTemplateVariables(JSON.stringify(serverConfig));
    const secretVars = vars.filter((v) => v.startsWith("secrets."));
    const unrendered = secretVars.map((v) => {
      return decodeFQSN(v.replace("secrets.", "")).secretName;
    });

    try {
      if (unrendered.length > 0) {
        const message = `${serverConfig.name} MCP Server has unresolved secrets: ${unrendered.join(", ")}
Set each secret as an environment variable or in a .env file (~/.continuous/.env, .continuous/.env, .continue/.env or .env in the project). Secrets are never fetched from a server.`;
        if (this.isHeadless) {
          throw new Error(message);
        } else {
          connection.warnings.push(message);
        }
      }

      // A server that never answers must not hold start-up: its time is
      // `connectionTimeout`, and a client that connects after that is closed.
      const waitMs = connectTimeoutMs(serverConfig);
      const client = await withTimeout(
        this.getConnectedClient(serverConfig, connection),
        waitMs,
        () => new McpConnectTimeoutError(serverName, waitMs),
        (late) => void late.close().catch(() => undefined),
      );

      connection.client = client;
      setConnectionStatus(connection, "connected");
      this.watchClose(client, connection);
      this.updateState();

      const capabilities = client.getServerCapabilities();

      const run = this.listRunner(serverName);
      if (capabilities?.prompts) await loadList("prompts", connection, run);
      if (capabilities?.tools) await loadList("tools", connection, run);
      await this.refreshPins(connection);
      // Its own lists answer from here
      connection.held = undefined;
    } catch (error) {
      const errorMessage = getErrorString(error);
      setConnectionStatus(connection, "error");
      recorderOf(connection).error(errorMessage);
      // A client still starting (a timeout) is stopped, not left running
      const unfinished = connection.client;
      connection.client = null;
      void Promise.resolve(unfinished?.close?.()).catch(() => undefined);

      // Convert any warnings to error at time of connection failure
      if (connection.warnings.length > 0) {
        const stderrContent = connection.warnings.join("\n");
        connection.error = `${errorMessage}\n\nServer stderr:\n${stderrContent}`;
        connection.warnings = [];
      } else {
        connection.error = errorMessage;
      }
      // What the person can do about a refused sign-in stays on the connection
      connection.warnings.push(...signInWarnings(error));

      logger.error("Failed to connect to MCP server", {
        name: serverName,
        error: connection.error,
      });
    }

    this.updateState();
  }

  /**
   * A connected server whose transport closes without us closing it went
   * away. Nothing reconnects it; its state says so, and its tools stay
   * offered for the hold, as after a restart. The SDK rejects the calls that
   * were out, so none of them hangs.
   */
  private watchClose(client: Client, connection: ServerConnection) {
    const name = connection.config?.name ?? "";
    const sdkClose = client.onclose;
    client.onclose = () => {
      sdkClose?.();
      if (
        connection.closing ||
        connection.client !== client ||
        connection.status !== "connected" ||
        this.connections.get(name) !== connection
      ) {
        return;
      }
      connection.held = holdLists(connection);
      setConnectionStatus(connection, "error");
      connection.error = MCP_SERVER_STOPPED;
      connection.client = null;
      recorderOf(connection).dropped();
      recorderOf(connection).error(MCP_SERVER_STOPPED);
      logger.warn("MCP server stopped", { name });
      this.updateState();
      this.noticeHoldEnd(connection);
    };
  }

  /** When a connection's hold ends, the tool list changes: publish it then. */
  private noticeHoldEnd(connection: ServerConnection) {
    const held = connection.held;
    if (!held) return;
    const timer = setTimeout(
      () => {
        if (connection.held !== held) return;
        connection.held = undefined;
        const name = connection.config?.name ?? "";
        if (this.connections.get(name) === connection) this.updateState();
      },
      Math.max(0, held.until - Date.now()) + 50,
    );
    // Never keeps the process alive
    (timer as { unref?: () => void }).unref?.();
  }

  /**
   * Stop a specific server
   */
  public async stopServer(serverName: string): Promise<void> {
    const connection = this.connections.get(serverName);
    if (connection) {
      await this.shutdownConnection(connection);
    }
  }

  /**
   * Shutdown all connections
   */
  public async shutdownConnections(hold = false): Promise<void> {
    const shutdownPromises = Array.from(this.connections.values()).map(
      (connection) => this.shutdownConnection(connection, hold),
    );
    await Promise.all(shutdownPromises);
    this.updateState();
  }

  /**
   * Shutdown a single connection
   */
  private async shutdownConnection(
    connection: ServerConnection,
    hold = false,
  ): Promise<void> {
    // `hold`: it is about to connect again, so what it offers is kept for
    // the connection that replaces it. Stopped by the person: nothing is.
    if (!hold) connection.held = undefined;
    else if (connection.status === "connected") {
      connection.held = holdLists(connection);
    }
    connection.closing = true;
    try {
      if (connection.client) {
        await connection.client.close();
      }
      setConnectionStatus(connection, "idle");
      connection.warnings = [];
      connection.client = null;
      connection.tools = [];
      connection.prompts = [];
      connection.error = undefined;
      this.updateState();
    } catch (error) {
      const errorMessage = getErrorString(error);
      logger.warn("Error shutting down MCP connection", {
        name: connection.config?.name,
        error: errorMessage,
      });
    }
  }

  public async cleanup(): Promise<void> {
    if (this.isShuttingDown) return;
    this.isShuttingDown = true;

    this.removeAllListeners();
    await this.shutdownConnections();
  }

  /**
   * Construct transport based on server configuration and connect client
   */
  private async getConnectedClient(
    serverConfig: MCPServerConfig,
    connection: ServerConnection,
  ): Promise<Client> {
    const client = new Client(
      { name: "continuous-cli-client", version: "1.0.0" },
      { capabilities: {} },
    );
    // Held from the start so a connect that times out can be stopped
    connection.client = client;
    this.watchListChanges(client, connection);
    enableElicitationLogged(client, serverConfig.name);

    // Revision 2026-07-28 servers answer `server/discover` and need no handshake;
    // everything else (and any failure of the probe) takes the classic path.
    if (
      !("command" in serverConfig) &&
      (serverConfig.type === undefined ||
        serverConfig.type === "streamable-http") &&
      serverConfig.requestOptions?.verifySsl !== false
    ) {
      const modern = await connectModernIfSupported({
        url: serverConfig.url,
        clientInfo: { name: "continuous-cli-client", version: "1.0.0" },
        name: serverConfig.name,
        log: (line) => logger.warn(line),
        headers: modernProbeHeaders(serverConfig, this.apiKeyCache),
      });
      if (modern) return modern as unknown as Client;
    }

    if ("command" in serverConfig) {
      // STDIO: no need to check type, just if command is present
      const transport = constructStdioTransport(serverConfig, connection);
      await client.connect(transport, {});
    } else {
      // SSE/HTTP: if type isn't explicit: try http and fall back to sse
      try {
        await this.withTokenRefresh(serverConfig.name, async () => {
          if (serverConfig.apiKey && !this.apiKeyCache.get(serverConfig.name)) {
            this.apiKeyCache.set(serverConfig.name, serverConfig.apiKey);
          }
          const apiKey = this.apiKeyCache.get(serverConfig.name);
          if (serverConfig.type === "sse") {
            const transport = constructSseTransport(serverConfig, apiKey);
            await client.connect(transport, {});
          } else if (serverConfig.type === "streamable-http") {
            const transport = constructHttpTransport(serverConfig, apiKey);
            await client.connect(transport, {});
          } else {
            try {
              const transport = constructHttpTransport(serverConfig, apiKey);
              await client.connect(transport, {});
            } catch (e) {
              if (isAuthError(e)) {
                throw e;
              }
              const transport = constructSseTransport(serverConfig, apiKey);
              await client.connect(transport, {});
            }
          }
        });
      } catch (error: unknown) {
        // A 401: sign in through mcp-remote, only when the person allowed it
        // (mcpRemoteFallback.ts). Otherwise nothing is started.
        const decision = mcpRemoteDecision({
          authError: isAuthError(error),
          headless: !!this.isHeadless,
          allowed: mcpRemoteFallbackAllowed(),
        });
        if (decision === "rethrow") throw error;
        const { name, url } = serverConfig;
        if (decision === "refuse") {
          throw new McpSignInNotAllowedError(name, url, error);
        }
        const notice = mcpRemoteRunningWarning(name, url);
        logger.info(notice);
        connection.warnings.push(notice);
        const transport = constructStdioTransport(
          { name, command: "npx", args: mcpRemoteArgs(url) },
          connection,
        );
        await client.connect(transport, {});
      }
    }

    return client;
  }
}
