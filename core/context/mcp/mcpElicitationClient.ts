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
 * Only form mode is declared; url mode is not supported.
 * Returns whether elicitation was enabled.
 */
export function enableElicitation(
  client: Client,
  server: string,
  signal?: () => AbortSignal | undefined,
): boolean {
  if (!getElicitationAsker()) return false;
  try {
    client.registerCapabilities({ elicitation: { form: {} } });
    client.setRequestHandler(ElicitRequestSchema, async (request, extra) =>
      resolveElicitation({
        server,
        params: request.params as Record<string, unknown>,
        level: currentQuestionsLevel,
        // read at request time: the host may have gone since the connect
        asker: getElicitationAsker(),
        signal: extra?.signal ?? signal?.(),
      }),
    );
    return true;
  } catch {
    // A client that cannot take the capability still connects, without it.
    return false;
  }
}
