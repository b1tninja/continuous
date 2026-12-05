import * as http from "node:http";
import type { AddressInfo } from "node:net";

/**
 * A local HTTP MCP server that behaves the way the Google Workspace MCP servers
 * do under revision 2026-07-28: `server/discover` instead of `initialize`, the
 * client's capabilities in `_meta` of every request, error -32021 when a write
 * needs a confirmation the client did not declare it can show, and otherwise a
 * `resultType: "input_required"` result whose `approval_choice` input request
 * is an `elicitation/create` form. The retry (the same tool, arguments and
 * `_meta`, the `requestState` echoed, the answer in `inputResponses`) completes
 * the call. Every request it receives is kept in `requests` for the test.
 */

export const CAPABILITIES_META = "io.modelcontextprotocol/clientCapabilities";
export const TOOL_NAME = "update_document";
export const FORM_MESSAGE = "**Quarterly plan**  \nEdit by you";
export const FORM_TITLE =
  "Allow continuous-client to use update_document on this document?";
const REQUEST_STATE = JSON.stringify({
  elicitationId: "e2e-1",
  requestBinding: "b1",
});

export interface ReceivedRequest {
  method: string;
  params: Record<string, any>;
}

export interface ModernServer {
  url: string;
  requests: ReceivedRequest[];
  close(): Promise<void>;
}

const APPROVAL_FORM = {
  method: "elicitation/create",
  params: {
    mode: "form",
    message: FORM_MESSAGE,
    requestedSchema: {
      type: "object",
      required: ["approval_choice"],
      properties: {
        approval_choice: {
          type: "string",
          title: FORM_TITLE,
          enum: [
            "ALLOW_ONCE",
            "ALLOW_AUDIENCE_ALWAYS",
            "ALLOW_TOOL_ALWAYS",
            "DENY_ONCE",
          ],
          enumNames: [
            "Allow once",
            "Always allow for this audience",
            "Always allow this tool",
            "Don't allow",
          ],
        },
      },
    },
  },
};

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

export async function startModernServer(): Promise<ModernServer> {
  const requests: ReceivedRequest[] = [];
  // The first call of each tool and arguments: what a retry must repeat
  const firstCalls: Record<string, any>[] = [];

  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      let msg: any;
      try {
        msg = JSON.parse(body);
      } catch {
        res.writeHead(400).end();
        return;
      }
      const params = msg.params ?? {};
      requests.push({ method: msg.method, params });
      const send = (status: number, payload: object) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, ...payload }));
      };
      // A notification has no id and gets no answer
      if (msg.id === undefined) {
        res.writeHead(202).end();
        return;
      }

      switch (msg.method) {
        case "server/discover":
          return send(200, {
            result: {
              resultType: "complete",
              supportedVersions: ["2026-07-28"],
              capabilities: { tools: {} },
              _meta: {
                "io.modelcontextprotocol/serverInfo": {
                  name: "elicit-modern",
                  version: "0.0.1",
                },
              },
            },
          });
        case "tools/list":
          return send(200, {
            result: {
              resultType: "complete",
              tools: [
                {
                  name: TOOL_NAME,
                  description:
                    "Updates a document after asking the person to confirm",
                  inputSchema: {
                    type: "object",
                    properties: { documentId: { type: "string" } },
                    required: ["documentId"],
                  },
                },
              ],
            },
          });
        case "tools/call": {
          const capabilities = params._meta?.[CAPABILITIES_META];
          if (!capabilities?.elicitation) {
            return send(400, {
              error: {
                code: -32021,
                message:
                  "Action could not be completed. This action requires user confirmation, which this client does not support.",
                data: { requiredCapabilities: { elicitation: { form: {} } } },
              },
            });
          }
          const answer = params.inputResponses?.approval_choice;
          if (!answer) {
            firstCalls.push(params);
            return send(200, {
              result: {
                resultType: "input_required",
                inputRequests: { approval_choice: APPROVAL_FORM },
                requestState: REQUEST_STATE,
              },
            });
          }
          // A retry repeats the original request and echoes the state exactly
          const original = firstCalls.find(
            (p) =>
              p.name === params.name && sameJson(p.arguments, params.arguments),
          );
          if (
            !original ||
            params.requestState !== REQUEST_STATE ||
            !sameJson(original._meta, params._meta)
          ) {
            return send(200, {
              error: {
                code: -32602,
                message:
                  "The retry does not match the request that asked for input",
              },
            });
          }
          const allowed =
            answer.action === "accept" &&
            typeof answer.content?.approval_choice === "string" &&
            answer.content.approval_choice.startsWith("ALLOW");
          return send(200, {
            result: {
              resultType: "complete",
              isError: !allowed,
              content: [
                {
                  type: "text",
                  text: allowed
                    ? "document updated"
                    : `UserDeniedAction: the person did not allow the update (${answer.action}${answer.content?.approval_choice ? ` ${answer.content.approval_choice}` : ""})`,
                },
              ],
            },
          });
        }
        default:
          return send(200, {
            error: { code: -32601, message: `no such method ${msg.method}` },
          });
      }
    });
  });

  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve()),
  );
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/mcp/v1`,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        // Node 18.2+: the extension's keep-alive connections would hold close()
        (
          server as { closeAllConnections?: () => void }
        ).closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}
