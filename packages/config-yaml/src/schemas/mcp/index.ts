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
