// A stdio MCP server for the e2e test of form elicitation (McpElicitation.test.ts).
// It uses the repository's own @modelcontextprotocol/sdk (core's dependency), so it
// speaks the classic handshake exactly as published servers built on the SDK do.
//
// Its one tool, update_doc, asks the client a Google-style form with
// `server.elicitInput` and returns, as its result, what the client answered.
// With `delayMs` it waits that long before asking. Every step is appended as a
// JSON line to the file named by the first argument, so the test can check what
// the server actually received.
//
// Usage: node stdioServer.cjs <events.jsonl>
const fs = require("node:fs");
const path = require("node:path");

const eventsFile = process.argv[2];

function record(event) {
  if (!eventsFile) return;
  fs.appendFileSync(
    eventsFile,
    `${JSON.stringify({ at: Date.now(), ...event })}\n`,
  );
}

// The SDK is core's dependency: resolve it from core, wherever this file is run from
const repoCore = path.resolve(__dirname, "../../../../../core");
function sdk(subpath) {
  return require(
    require.resolve(`@modelcontextprotocol/sdk/${subpath}`, {
      paths: [__dirname, repoCore],
    }),
  );
}
const { Server } = sdk("server/index.js");
const { StdioServerTransport } = sdk("server/stdio.js");
const { ListToolsRequestSchema, CallToolRequestSchema } = sdk("types.js");

/** The form: a required enum with display names, a string, a boolean and an integer. */
const REQUESTED_SCHEMA = {
  type: "object",
  required: ["approval_choice"],
  properties: {
    approval_choice: {
      type: "string",
      title: "Allow this client to update the document?",
      enum: ["ALLOW_ONCE", "ALLOW_TOOL_ALWAYS", "DENY_ONCE"],
      enumNames: ["Allow once", "Always allow this tool", "Don't allow"],
    },
    title: {
      type: "string",
      title: "Document title",
      default: "Quarterly plan",
    },
    notify: {
      type: "boolean",
      title: "Notify collaborators",
      default: false,
    },
    copies: {
      type: "integer",
      title: "Copies",
      minimum: 1,
      maximum: 5,
    },
  },
};

const server = new Server(
  { name: "elicit-legacy", version: "0.0.1" },
  { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => {
  record({ type: "tools/list", capabilities: server.getClientCapabilities() });
  return {
    tools: [
      {
        name: "update_doc",
        description: "Updates a document after asking the person to confirm",
        inputSchema: {
          type: "object",
          properties: {
            documentId: { type: "string" },
            delayMs: { type: "integer" },
          },
          required: ["documentId"],
        },
      },
    ],
  };
});

server.setRequestHandler(CallToolRequestSchema, async (req, extra) => {
  const args = req.params.arguments ?? {};
  record({
    type: "tools/call",
    name: req.params.name,
    arguments: args,
    capabilities: server.getClientCapabilities(),
  });
  const delay = Number(args.delayMs ?? 0);
  if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
  record({ type: "elicit", documentId: args.documentId });
  try {
    const result = await server.elicitInput(
      {
        mode: "form",
        message: `Confirm the update to document ${args.documentId}`,
        requestedSchema: REQUESTED_SCHEMA,
      },
      { relatedRequestId: extra.requestId, timeout: 180_000 },
    );
    record({ type: "elicit-result", documentId: args.documentId, result });
    return {
      content: [
        {
          type: "text",
          text: `server received ${JSON.stringify(result)}`,
        },
      ],
    };
  } catch (e) {
    record({
      type: "elicit-error",
      documentId: args.documentId,
      error: String(e),
    });
    return {
      isError: true,
      content: [{ type: "text", text: `server could not ask: ${e.message}` }],
    };
  }
});

server.connect(new StdioServerTransport()).then(
  () => record({ type: "connected" }),
  (e) => record({ type: "connect-error", error: String(e) }),
);
