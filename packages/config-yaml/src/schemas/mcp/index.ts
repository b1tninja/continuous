import { z } from "zod";
import { requestOptionsSchema } from "../../schemas/models.js";

const baseMcpServerSchema = z.object({
  name: z.string(),
  serverName: z.string().optional(),
  faviconUrl: z.string().optional(),
  sourceFile: z.string().optional(), // Added during loading
  sourceSlug: z.string().optional(), // Added during loading
  /** Milliseconds the client waits for the server to connect (20 000 when not set). */
  connectionTimeout: z.number().gt(0).optional(),
  /**
   * Milliseconds one tool call may take. Not set: `connectionTimeout` when
   * that is set (as before this key existed), otherwise 60 000.
   */
  toolTimeout: z.number().gt(0).optional(),
});

const stdioMcpServerSchema = baseMcpServerSchema.extend({
  command: z.string(),
  type: z.literal("stdio").optional(),
  args: z.array(z.string()).optional(),
  env: z.record(z.string(), z.string()).optional(),
  cwd: z.string().optional(),
  /** A `.env` file read at start; a relative path is looked up from `cwd`. */
  envFile: z.string().optional(),
  /** Names of the editor's own environment variables to hand to the server. */
  envPassthrough: z.array(z.string()).optional(),
  /**
   * `false` keeps the standard proxy, certificate, locale and cache variables
   * from this server. Not set: a server of your own gets them.
   */
  envDefaults: z.boolean().optional(),
  /** The parts of `requestOptions` that apply to a local server. */
  requestOptions: requestOptionsSchema
    .pick({ useSystemCa: true, caBundlePath: true })
    .optional(),
});
export type StdioMcpServer = z.infer<typeof stdioMcpServerSchema>;

/**
 * Authorization request parameters that make up the flow itself. They are derived
 * per request, so a configured value would only produce a failure the server
 * reports as an opaque error. Keep in step with RESERVED_AUTHORIZE_PARAMS in
 * core/context/mcp/mcpOauthSettings.ts.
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

const sseOrHttpMcpServerSchema = baseMcpServerSchema.extend({
  url: z.string(), // .url() fails with e.g. IP addresses
  type: z.union([z.literal("sse"), z.literal("streamable-http")]).optional(),
  apiKey: z.string().optional(),
  requestOptions: requestOptionsSchema.optional(),
  /** OAuth sign-in settings for servers that require it. */
  oauth: z
    .object({
      /** Port of the local redirect server used while signing in (default 3000). */
      callbackPort: z.number().int().min(1).max(65535).optional(),
      /**
       * Client id registered with the server's authorization server. When set,
       * dynamic client registration is not used (for example GitHub's MCP server,
       * which has none).
       */
      clientId: z.string().min(1).optional(),
      /**
       * Secret of that client, for servers that issue one. Write it as
       * `${{ secrets.NAME }}`, never inline.
       */
      clientSecret: z.string().min(1).optional(),
      /**
       * Host name in the redirect URI. The local listener binds loopback only
       * either way (default "localhost"; RFC 8252 prefers the IP literal).
       */
      redirectHost: z.enum(["localhost", "127.0.0.1"]).optional(),
      /**
       * Path that follows the host and port in the redirect URI (default none, so
       * the redirect is `http://localhost:<port>`). For a client registered with a
       * path, such as `http://localhost:8765/oauth/callback`.
       */
      callbackPath: z
        .string()
        .regex(
          /^\/[^?#\s]*$/,
          "Start with / and leave out any query or fragment",
        )
        .optional(),
      /**
       * Extra query parameters on the authorization request, for a server that
       * needs them (an `audience`, for example).
       * Those that make up the flow itself cannot be set.
       */
      authorizeParams: z
        .record(z.string().min(1), z.string())
        .refine(
          (params) =>
            !Object.keys(params).some((key) =>
              RESERVED_AUTHORIZE_PARAMS.has(key.trim().toLowerCase()),
            ),
          {
            message: `authorizeParams cannot set ${[...RESERVED_AUTHORIZE_PARAMS].join(", ")}: the sign-in sets them itself`,
          },
        )
        .optional(),
    })
    .optional(),
});
export type SseMcpServer = z.infer<typeof sseOrHttpMcpServerSchema>;
export type HttpMcpServer = z.infer<typeof sseOrHttpMcpServerSchema>;

export const mcpServerSchema = z.union([
  stdioMcpServerSchema,
  sseOrHttpMcpServerSchema,
]);
export type MCPServer = z.infer<typeof mcpServerSchema>;

export const partialMcpServerSchema = z.union([
  stdioMcpServerSchema.partial(),
  sseOrHttpMcpServerSchema.partial(),
]);
export type PartialMCPServer = z.infer<typeof partialMcpServerSchema>;
