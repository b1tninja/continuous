/**
 * A plain sentence for why an MCP server did not start, from the raw text
 * core recorded. The raw text stays available behind the row (it opens as a
 * file); this is only what the row says first. The patterns are the messages
 * `MCPConnection`, `MCPOauth` and the connection probe write today
 * (settings row ST13).
 */

export type McpFailureCause =
  | "port-in-use"
  | "secret-missing"
  | "program-missing"
  | "certificate"
  | "both-transports"
  | "needs-sign-in"
  | "refused-key"
  | "timeout"
  | "exited";

export interface McpFailure {
  cause: McpFailureCause;
  sentence: string;
}

/** How long a connection may take when the entry sets no `connectionTimeout`. */
export const DEFAULT_CONNECT_SECONDS = 20;

const INSTALL_HINT: Record<string, string> = {
  uv: "Install uv, then Reload.",
  uvx: "Install uv, then Reload.",
  node: "Install Node.js, then Reload.",
  npx: "Install Node.js, then Reload.",
};

function programMissing(text: string): string | undefined {
  const quoted = /command "([^"]*)" not found/i.exec(text);
  const spawned = /spawn (\S+) ENOENT/i.exec(text);
  return quoted?.[1] ?? spawned?.[1];
}

/**
 * `errors` and `infos` are the lines core recorded for the server;
 * `connectSeconds` is the entry's connect timeout when it sets one.
 */
export function describeMcpFailure(
  errors: string[],
  infos: string[] = [],
  connectSeconds?: number,
): McpFailure | undefined {
  const text = errors.join("\n");

  const port = /callback port (\d+) is already in use/i.exec(text);
  if (port) {
    return {
      cause: "port-in-use",
      sentence: `Sign-in needs port ${port[1]} and another program is using it. Choose another port in Edit.`,
    };
  }

  const secrets = /has unresolved secrets: ([^\n]*?)\.(?:\n|$)/i.exec(text);
  if (secrets) {
    const names = secrets[1].split(/,\s*/).filter(Boolean);
    return {
      cause: "secret-missing",
      sentence:
        names.length === 1
          ? `The secret ${names[0]} has no value here. Enter it.`
          : `The secrets ${names.join(", ")} have no value here. Enter them.`,
    };
  }

  const program = programMissing(text);
  if (program) {
    return {
      cause: "program-missing",
      sentence: `Could not start: "${program}" was not found. ${INSTALL_HINT[program] ?? "Install it or give its full path in Edit, then Reload."}`,
    };
  }

  if (/certificate|self[- ]signed|UNABLE_TO_VERIFY|CERT_/i.test(text)) {
    return {
      cause: "certificate",
      sentence:
        'The server\'s certificate is not trusted. See "Certificates" in Edit.',
    };
  }

  if (/failed both SSE and HTTP/i.test(text)) {
    return {
      cause: "both-transports",
      sentence:
        "Could not connect over Streamable HTTP or the older SSE. Check the URL.",
    };
  }

  if (infos.some((i) => /requires sign-in|expired or was revoked/i.test(i))) {
    return {
      cause: "needs-sign-in",
      sentence: "This server needs you to sign in.",
    };
  }
  if (/\b401\b|unauthori[sz]ed/i.test(text)) {
    return {
      cause: "refused-key",
      sentence: "The server refused the key. Check the header or key in Edit.",
    };
  }

  if (/connection timed out/i.test(text)) {
    const waited =
      connectSeconds === undefined
        ? `No answer in time (${DEFAULT_CONNECT_SECONDS} s unless the entry sets its own).`
        : `No answer after ${connectSeconds} s.`;
    // Core names what it was waiting for. Only the server's own handshake is
    // the server being slow; any other step is the editor or this machine.
    const step = /connection timed out while waiting for ([^\n]+)/i.exec(
      text,
    )?.[1];
    // Or says this window was held up: the time was not the server's
    const held = /held up for (\d+) s while this ran/i.exec(text)?.[1];
    if (held) {
      return {
        cause: "timeout",
        sentence: `${waited} This window was busy for ${held} s of that, so the server may be fine. Reload the window, and try again.`,
      };
    }
    if (step && !/handshake|list of/i.test(step)) {
      return {
        cause: "timeout",
        sentence: `${waited} The server was not the slow part: it was waiting for ${step.replace(/\.$/, "")}, before the server was started. Reload the window, and report this if it stays.`,
      };
    }
    return {
      cause: "timeout",
      sentence: `${waited} The first run of an npx server can take longer. Try again, or raise the connect timeout.`,
    };
  }

  if (/connection closed|process output:/i.test(text)) {
    return {
      cause: "exited",
      sentence:
        "The server stopped right after it started. Its last lines are in Logs.",
    };
  }
  return undefined;
}
