import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";

import {
  currentQuestionsLevel,
  getElicitationAsker,
  resolveElicitation,
} from "./mcpElicitation";

/**
 * Let an SDK client answer `elicitation/create`. Call it before `connect()`:
 * the capability is part of the handshake, and the SDK refuses a handler for a
 * capability that was not declared. With no host asker registered nothing is
 * declared, so a server that needs confirmation says so itself instead of
 * waiting for a form that never comes.
 *
 * Form mode is always declared; url mode only when the host can show a page
 * to the person and open it (`askUrl`).
 * Says whether elicitation was enabled and, when not, why.
 */
export function enableElicitation(
  client: Client,
  server: string,
  signal?: () => AbortSignal | undefined,
  log?: (line: string) => void,
): { enabled: true } | { enabled: false; reason: string } {
  if (!getElicitationAsker()) {
    return {
      enabled: false,
      reason:
        "this host has not registered a way to ask you, so confirmations the server needs will be refused",
    };
  }
  try {
    client.registerCapabilities({
      elicitation: {
        form: {},
        ...(getElicitationAsker()?.askUrl ? { url: {} } : {}),
      },
    });
    client.setRequestHandler(ElicitRequestSchema, async (request, extra) =>
      resolveElicitation({
        server,
        params: request.params as Record<string, unknown>,
        level: currentQuestionsLevel,
        // read at request time: the host may have gone since the connect
        asker: getElicitationAsker(),
        signal: extra?.signal ?? signal?.(),
        log,
      }),
    );
    return { enabled: true };
  } catch (e) {
    // A client that cannot take the capability still connects, without it.
    return {
      enabled: false,
      reason: e instanceof Error ? e.message : String(e),
    };
  }
}
