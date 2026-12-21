import { noteAgentCut } from "../../util/chatDebugLog";

/**
 * A request is sent while the previous request of the session is still
 * streaming (its `streamActivity` has no end). There should be one at a time.
 * Two agent loops writing into the same history showed as calls with no name,
 * arguments split between messages and a chat waiting for ever on "Sending the
 * tool results to the model". This only reports: ending the older request
 * could strand the turn.
 */
export function requestOverlaps(
  previous: { endedAt?: number } | undefined,
): boolean {
  return previous !== undefined && previous.endedAt === undefined;
}

/** The line written when a request is sent beside another one. */
export const OVERLAP_NOTICE =
  "A request was sent while the previous request of this session was still streaming";

/** Reports an overlap: to the console and to the chat debug log. */
export function reportOverlap(
  previous: { endedAt?: number } | undefined,
): boolean {
  if (!requestOverlaps(previous)) return false;
  console.warn(OVERLAP_NOTICE);
  noteAgentCut(OVERLAP_NOTICE);
  return true;
}
