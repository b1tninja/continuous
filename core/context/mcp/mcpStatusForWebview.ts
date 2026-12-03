import type { MCPServerStatus } from "../..";

/**
 * A server's status as the settings page gets it. The status carries the
 * server's rendered options, and the page reads only some of them: what it
 * never reads is left out, so a rendered credential is not in the webview
 * for no reason.
 *
 * Left out: `apiKey`, the OAuth client secret, and everything of
 * `requestOptions` but the headers (proxy URLs with a password, client
 * certificate passphrases).
 *
 * Still sent, with their values: `env` and the request headers. "Copy to..."
 * for a server this page cannot write (one from another tool's JSON file, or
 * from the selected assistant) builds its draft from them
 * (`draftFromStatus` in gui McpServerCard.tsx), and has no other source.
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
  if (out.requestOptions) {
    const { headers } = out.requestOptions;
    if (headers) {
      out.requestOptions = { headers };
    } else {
      delete out.requestOptions;
    }
  }
  return out;
}
