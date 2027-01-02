import { contextRecord } from "../contextView/current.js";
import type { ContextRecord } from "../contextView/record.js";
import { logger } from "../util/logger.js";

import type { ServerState } from "./serve.helpers.js";

/**
 * The `context` field of `GET /state` (plans/ROADMAP.md J0): the record
 * `/context` prints, names and counts only. Null until the session has sent
 * a model request, because building the system message and the tool list
 * before that would start work a poll must not start.
 */
export function getContextStateSnapshot(
  state: ServerState,
): ContextRecord | null {
  try {
    return contextRecord({
      history: state.session?.history ?? [],
      sessionId: state.session?.sessionId,
      usage: state.session?.usage,
    });
  } catch (error) {
    logger.debug("Could not build the context record:", error);
    return null;
  }
}
