import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";

/**
 * The HTTP status an MCP transport error carries. The SDK's SseError and
 * StreamableHTTPError put the response's status in `code`; other clients use
 * `status`. Read from the field, not the class, so an error from a second
 * copy of the SDK is still understood.
 */
export function httpStatusOf(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const { code, status } = error as { code?: unknown; status?: unknown };
  if (typeof code === "number") return code;
  if (typeof status === "number") return status;
  return undefined;
}

/**
 * Whether the server refused the connection for lack of credentials: an HTTP
 * 401, or the SDK's UnauthorizedError. Nothing else counts. A 405 is how a
 * server without the streamable HTTP transport answers, not a sign-in
 * request, and a "401" that only appears in an error's text is not a status.
 */
export function isAuthError(error: unknown): boolean {
  if (error instanceof UnauthorizedError) return true;
  return httpStatusOf(error) === 401;
}
