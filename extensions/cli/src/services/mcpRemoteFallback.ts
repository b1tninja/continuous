/**
 * Signing in to a remote MCP server through the `mcp-remote` package.
 *
 * When a remote server answers the connection with HTTP 401, `cn` can run
 * `npx -y mcp-remote <url>`, which downloads that package from npm, runs it,
 * and lets it open a browser to sign in. That is a program from the network
 * started on the person's machine, so it is off unless they turn it on:
 * `CONTINUE_MCP_REMOTE_FALLBACK=1` (or on, true, yes). Without it nothing is
 * started and the connection says what happened and how to allow it. A
 * headless run never uses the fallback, whatever the variable says.
 */
export const MCP_REMOTE_FALLBACK_ENV = "CONTINUE_MCP_REMOTE_FALLBACK";

export function mcpRemoteFallbackAllowed(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const v = env[MCP_REMOTE_FALLBACK_ENV]?.trim().toLowerCase();
  return v === "1" || v === "on" || v === "true" || v === "yes";
}

const SUPABASE_SCOPES = [
  "organizations:read",
  "projects:read",
  "database:read",
  "analytics:read",
  "secrets:read",
  "edge_functions:read",
  "environment:read",
  "storage:read",
];

/** The arguments `npx` is started with for this server. */
export function mcpRemoteArgs(url: string): string[] {
  const args = ["-y", "mcp-remote", url];
  // Supabase's MCP server needs its OAuth scopes named
  if (url.includes("mcp.supabase.com")) {
    args.push(
      "--static-oauth-client-metadata",
      JSON.stringify({ scope: SUPABASE_SCOPES.join(" ") }),
    );
  }
  return args;
}

/**
 * The connection's warning when the fallback is off: what the server said,
 * what `cn` can do about it, and exactly how to allow that.
 */
export function mcpRemoteOffWarning(serverName: string, url: string): string {
  return [
    `${serverName} answered with an authentication error (HTTP 401), so it is not connected.`,
    `cn can sign in through the mcp-remote package if you allow it: it would run \`npx -y mcp-remote ${url}\`, which downloads that package from npm and runs it on this machine.`,
    `To allow it, set ${MCP_REMOTE_FALLBACK_ENV}=1 in your environment and start cn again.`,
    `If the server takes a key instead, set \`apiKey\` or \`requestOptions.headers\` for it in your config.`,
  ].join("\n");
}

/** The connection's warning when the fallback is on and is being used. */
export function mcpRemoteRunningWarning(
  serverName: string,
  url: string,
): string {
  return [
    `${serverName} answered with an authentication error (HTTP 401). Running \`npx -y mcp-remote ${url}\` to sign in, because ${MCP_REMOTE_FALLBACK_ENV} is on.`,
    `mcp-remote makes its own connection: this server's requestOptions (headers, proxy, certificates) and apiKey are not passed to it.`,
  ].join("\n");
}

/**
 * Thrown in place of the server's 401 when the fallback is off. Its message
 * is the connection's error; `warning` goes on the connection's warnings.
 */
export class McpSignInNotAllowedError extends Error {
  readonly warning: string;
  constructor(serverName: string, url: string, cause: unknown) {
    super(
      `${serverName} answered with an authentication error (HTTP 401) and cn did not sign in.`,
      { cause },
    );
    this.name = "McpSignInNotAllowedError";
    this.warning = mcpRemoteOffWarning(serverName, url);
  }
}

/** The warnings a failed connection keeps after its error is recorded. */
export function signInWarnings(error: unknown): string[] {
  return error instanceof McpSignInNotAllowedError ? [error.warning] : [];
}

/**
 * What to do with a remote server's connection error: `rethrow` it (not an
 * authentication error, or a headless run), `refuse` to sign in because the
 * fallback is off, or `run` mcp-remote.
 */
export function mcpRemoteDecision(facts: {
  authError: boolean;
  headless: boolean;
  allowed: boolean;
}): "rethrow" | "refuse" | "run" {
  if (!facts.authError || facts.headless) return "rethrow";
  return facts.allowed ? "run" : "refuse";
}
