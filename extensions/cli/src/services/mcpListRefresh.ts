import {
  PromptListChangedNotificationSchema,
  ToolListChangedNotificationSchema,
} from "@modelcontextprotocol/sdk/types.js";
import {
  listPromptsPaged,
  listToolsPaged,
  type ListingClient,
} from "core/context/mcp/mcpClientLists.js";

import { getErrorString } from "../util/error.js";
import { logger } from "../util/logger.js";

/**
 * Reading a server's tool and prompt lists, at connect and again when the
 * server says they changed (`notifications/tools/list_changed`, and the same
 * for prompts). A changed tool list lands on the connection and, through
 * MCPService's state, in the next request's tool list, where the warm-cache
 * hold (src/tools/toolListHold.ts) decides when it is offered.
 */

export type ListKind = "tools" | "prompts";

/** What of a connection the lists are read into. */
export interface ListTarget {
  config?: { name: string };
  tools: any[];
  prompts: any[];
  warnings: string[];
}

/** Runs one operation against the server's live client, as MCPService does. */
export type ListRunner = <T>(
  operation: (client: ListingClient) => Promise<T>,
) => Promise<T>;

/**
 * Read one list into the connection. A failure is a warning on the connection,
 * not an error: the server is still connected, and the list keeps what it had.
 */
export async function loadList(
  kind: ListKind,
  target: ListTarget,
  run: ListRunner,
  verb: "load" | "reload" = "load",
): Promise<void> {
  try {
    const read = kind === "tools" ? listToolsPaged : listPromptsPaged;
    const { items, warning } = await run<{ items: any[]; warning?: string }>(
      (client) => read(client),
    );
    if (warning) target.warnings.push(warning);
    target[kind] = items;
  } catch (error) {
    const errorMessage = getErrorString(error);
    target.warnings.push(`Failed to ${verb} ${kind}: ${errorMessage}`);
    logger.warn(`Failed to ${verb} MCP ${kind}`, {
      name: target.config?.name,
      error: errorMessage,
    });
  }
}

/**
 * One run at a time. A call made while one is running does not start a second
 * in parallel; it asks for one more run after the current one, however many
 * calls came in, so a burst of notifications ends on the latest list.
 */
export function serialized(task: () => Promise<void>): () => Promise<void> {
  let running: Promise<void> | undefined;
  let again = false;
  return () => {
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      try {
        do {
          again = false;
          await task();
        } while (again);
      } finally {
        running = undefined;
      }
    })();
    return running;
  };
}

/** The part of the SDK client the handlers need. */
export interface NotifyingClient {
  setNotificationHandler?: (schema: any, handler: () => Promise<void>) => void;
}

/**
 * Call `onTools` / `onPrompts` when the server announces a change. A client
 * without notification support (the stateless one) is left alone. A handler
 * that throws is logged, never raised into the transport.
 */
export function attachListChangeHandlers(
  client: NotifyingClient,
  handlers: {
    onTools: () => Promise<void>;
    onPrompts: () => Promise<void>;
  },
): void {
  if (typeof client.setNotificationHandler !== "function") return;
  const guarded = (task: () => Promise<void>) => {
    const once = serialized(task);
    return async () => {
      try {
        await once();
      } catch (error) {
        logger.warn("Failed to apply an MCP list change", {
          error: getErrorString(error),
        });
      }
    };
  };
  client.setNotificationHandler(
    ToolListChangedNotificationSchema,
    guarded(handlers.onTools),
  );
  client.setNotificationHandler(
    PromptListChangedNotificationSchema,
    guarded(handlers.onPrompts),
  );
}
