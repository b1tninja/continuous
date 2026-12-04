import type { McpOauthSettings } from "../..";
import type { McpOauthOptions } from "./MCPOauth";

/** Map the per-server `oauth` config block to the provider options. */
export function oauthOptionsFromSettings(
  settings: McpOauthSettings | undefined,
): Pick<
  McpOauthOptions,
  | "callbackPort"
  | "callbackPath"
  | "clientId"
  | "clientSecret"
  | "redirectHost"
  | "authorizeParams"
> {
  return {
    callbackPort: settings?.callbackPort,
    callbackPath: settings?.callbackPath,
    clientId: settings?.clientId,
    clientSecret: settings?.clientSecret,
    redirectHost: settings?.redirectHost,
    authorizeParams: settings?.authorizeParams,
  };
}

/**
 * Authorization request parameters that make up the flow itself. Never taken from
 * settings, whatever the config says. Keep in step with the schema in
 * packages/config-yaml/src/schemas/mcp/index.ts.
 */
const RESERVED_AUTHORIZE_PARAMS = new Set([
  "client_id",
  "redirect_uri",
  "response_type",
  "state",
  "code_challenge",
  "code_challenge_method",
  "code_verifier",
  "scope",
  "resource",
]);

export function isReservedAuthorizeParam(key: string): boolean {
  return RESERVED_AUTHORIZE_PARAMS.has(key.trim().toLowerCase());
}
