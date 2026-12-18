import { NEW_SESSION_TITLE } from "./constants.js";

/** The longest title a person can give a session. */
export const MAX_SESSION_TITLE_LENGTH = 100;

/**
 * The title a person typed, made fit to store: line breaks and runs of
 * whitespace become one space, the ends are trimmed, and a title over
 * MAX_SESSION_TITLE_LENGTH characters is cut (by code point, so a surrogate
 * pair is never split). Answers undefined when nothing is left, or when the
 * text is the placeholder title: neither names a session.
 */
export function normalizeSessionTitle(raw: string): string | undefined {
  const collapsed = raw.replace(/\s+/gu, " ").trim();
  if (collapsed === "" || collapsed === NEW_SESSION_TITLE) return undefined;
  const points = Array.from(collapsed);
  if (points.length <= MAX_SESSION_TITLE_LENGTH) return collapsed;
  return points.slice(0, MAX_SESSION_TITLE_LENGTH).join("").trimEnd();
}
