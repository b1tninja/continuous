import type { MCPServerStatus } from "../..";

/**
 * A server's status as the settings page gets it. The status carries the
 * server's rendered options, and the page reads only some of them: what it
 * never reads is left out, so a rendered credential is not in the webview
 * for no reason.
 *
 * Left out: `apiKey`, the OAuth client secret, every environment variable
 * value (`env`) and `requestOptions` as a whole (header values, proxy URLs
 * with a password, client certificate passphrases). An environment value or
 * a header value can be a secret whatever it is called.
 *
 * Sent instead: `envNames` and `headerNames`, the names alone. "Copy to..."
 * for a server this page cannot write starts its draft from them, with the
 * values left empty for the person to fill in (`draftFromStatus` in gui
 * McpServerCard.tsx). A server this page can write is copied through
 * `mcp/getDraft`, which holds its credentials in core.
 */
export function mcpStatusForWebview(status: MCPServerStatus): MCPServerStatus {
  const out = { ...status } as MCPServerStatus & {
    apiKey?: string;
    oauth?: { clientSecret?: string };
    client?: unknown;
  };
  delete out.apiKey;
  delete out.client;
  if (out.oauth) {
    const { clientSecret: _clientSecret, ...oauth } = out.oauth;
    out.oauth = oauth;
  }
  const env = "env" in out ? out.env : undefined;
  if (env) out.envNames = Object.keys(env);
  if ("env" in out) delete out.env;
  const headers = out.requestOptions?.headers;
  if (headers) out.headerNames = Object.keys(headers);
  delete out.requestOptions;
  return out;
}
