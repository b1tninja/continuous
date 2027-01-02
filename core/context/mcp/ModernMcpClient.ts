import {
  currentQuestionsLevel,
  elicitationHandler,
  modernClientCapabilities,
} from "./mcpElicitation";
import { FetchLike, RpcError, postRpc } from "./mcpHttpRpc";
import { InputRequestHandler, resolveInputRequired } from "./mcpMrtr";
import {
  ClientIdentity,
  DiscoverResult,
  UNSUPPORTED_PROTOCOL_VERSION_CODE,
  buildRequestMeta,
} from "./mcpRevision";
import { ToolListAge } from "./mcpToolListAge";

export interface ModernClientOptions {
  url: string;
  clientInfo: ClientIdentity;
  discover: DiscoverResult;
  headers?: Record<string, string>;
  fetch?: FetchLike;
  onInputRequest?: InputRequestHandler;
  /** The name the server has in the configuration; the host name when unknown */
  name?: string;
  /** Where lines for the server's log go */
  log?: (line: string) => void;
}

/** JSON-RPC code of `MissingRequiredClientCapability`. */
export const MISSING_CLIENT_CAPABILITY_CODE = -32021;

interface CallOpts {
  signal?: AbortSignal;
  timeout?: number;
}

function serverLabel(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

/**
 * What a person reads when a server refuses because this client did not
 * declare a capability the action needs (error -32021): which server, what is
 * missing and what to do about it.
 */
export function missingCapabilityMessage(
  server: string,
  serverText: string | undefined,
  data: unknown,
): string {
  const required =
    typeof data === "object" && data !== null
      ? (data as { requiredCapabilities?: unknown }).requiredCapabilities
      : undefined;
  const needs =
    required && typeof required === "object"
      ? Object.entries(required as Record<string, unknown>)
          .map(([name, v]) =>
            v && typeof v === "object" && Object.keys(v).length > 0
              ? `${name}.${Object.keys(v).join(".")}`
              : name,
          )
          .join(", ")
      : "an unnamed capability";
  return (
    `${server} refused this action: it needs your confirmation, and this client did not ` +
    `offer a way to ask (missing client capability: ${needs}). ` +
    (serverText ? `The server said: "${serverText}". ` : "") +
    `Use a client or host that can show the server's question, or the server's no-approval ` +
    `endpoint where it has one (Google Workspace servers: the /mcp/v1self address).`
  );
}

export class McpRpcError extends Error {
  constructor(
    public readonly code: number,
    message: string,
    public readonly data?: unknown,
  ) {
    super(message);
    this.name = "McpRpcError";
  }
}

/**
 * Stateless client for revision 2026-07-28 over Streamable HTTP: no
 * handshake, no session id, `_meta` on every request. It offers the methods of
 * the SDK `Client` that the callers use, so it can stand in for it.
 */
export class ModernMcpClient {
  private nextId = 1;
  private closed = false;
  /** How fresh the tool list last read is (mcpToolListAge.ts). */
  readonly toolListAge = new ToolListAge();

  constructor(private readonly opts: ModernClientOptions) {}

  getServerCapabilities() {
    return this.opts.discover.capabilities as any;
  }

  getInstructions() {
    return this.opts.discover.instructions;
  }

  getServerVersion() {
    return this.opts.discover.serverInfo as any;
  }

  async close() {
    this.closed = true;
    this.toolListAge.end();
  }

  private label(): string {
    return this.opts.name || serverLabel(this.opts.url);
  }

  private async send(
    method: string,
    params: Record<string, unknown>,
    o?: CallOpts,
  ): Promise<Record<string, unknown>> {
    if (this.closed) throw new Error("MCP client is closed");
    const signal =
      o?.timeout && o.signal
        ? AbortSignal.any([o.signal, AbortSignal.timeout(o.timeout)])
        : o?.timeout
          ? AbortSignal.timeout(o.timeout)
          : o?.signal;
    // The request id is new on every attempt, retries included.
    const { status, response } = await postRpc({
      url: this.opts.url,
      method,
      id: this.nextId++,
      params: {
        ...params,
        _meta: {
          ...(params._meta as object),
          // read now: a host that registered its asker after the connect still
          // gets the questions the server needs to put to the person
          ...buildRequestMeta(
            this.opts.clientInfo,
            modernClientCapabilities(!!this.opts.onInputRequest),
          ),
        },
      },
      headers: this.opts.headers,
      fetch: this.opts.fetch,
      signal,
    });
    if (!response) {
      throw new McpRpcError(
        -32603,
        `${method}: HTTP ${status} without a JSON-RPC answer`,
      );
    }
    if (response.error) {
      const e: RpcError = response.error;
      const hint =
        e.code === UNSUPPORTED_PROTOCOL_VERSION_CODE
          ? " (the server dropped revision 2026-07-28)"
          : "";
      if (e.code === MISSING_CLIENT_CAPABILITY_CODE) {
        const message = missingCapabilityMessage(
          this.label(),
          e.message,
          e.data,
        );
        try {
          this.opts.log?.(message);
        } catch {
          // a log never blocks an answer
        }
        throw new McpRpcError(e.code, message, e.data);
      }
      throw new McpRpcError(e.code, `${e.message ?? "error"}${hint}`, e.data);
    }
    return (response.result ?? {}) as Record<string, unknown>;
  }

  /** A request whose result may ask for more input (tools/call, prompts/get, resources/read). */
  private call(method: string, params: Record<string, unknown>, o?: CallOpts) {
    return resolveInputRequired(
      (p) => this.send(method, p, o),
      params,
      this.opts.onInputRequest ??
        elicitationHandler(
          currentQuestionsLevel,
          undefined,
          this.label(),
          undefined,
          o?.signal,
          this.opts.log,
        ),
    );
  }

  async listTools(params: any = {}, o?: CallOpts): Promise<any> {
    const result = await this.send("tools/list", params, o);
    this.toolListAge.notePage(result, !params?.cursor);
    return result;
  }
  listResources(params: any = {}, o?: CallOpts): Promise<any> {
    return this.send("resources/list", params, o);
  }
  listResourceTemplates(params: any = {}, o?: CallOpts): Promise<any> {
    return this.send("resources/templates/list", params, o);
  }
  listPrompts(params: any = {}, o?: CallOpts): Promise<any> {
    return this.send("prompts/list", params, o);
  }
  /** Same shape as the SDK: the second argument is a result schema, unused here. */
  callTool(params: any, _schema?: unknown, o?: CallOpts): Promise<any> {
    return this.call("tools/call", params, o).catch((error) => {
      this.toolListAge.noteCallError(error);
      throw error;
    });
  }
  getPrompt(params: any, o?: CallOpts): Promise<any> {
    return this.call("prompts/get", params, o);
  }
  readResource(params: any, o?: CallOpts): Promise<any> {
    return this.call("resources/read", params, o);
  }
}
