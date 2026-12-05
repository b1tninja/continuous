import type { SessionEnvironment } from "core";

/**
 * The session's environment as requests use it: none when core said the
 * environment disclosure is off (`environment.detail: off`,
 * `CONTINUOUS_ENV_DISCLOSURE=legacy`), so the request is built as before the
 * disclosure, byte for byte. A saved environment is kept with the session.
 */
export function environmentInUse(session: {
  environment?: SessionEnvironment;
  environmentOff?: string;
}): SessionEnvironment | undefined {
  return session.environmentOff ? undefined : session.environment;
}
