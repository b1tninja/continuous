import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { afterEach, describe, expect, it } from "vitest";

import { setElicitationAsker } from "./mcpElicitation";
import { enableElicitation } from "./mcpElicitationClient";

/** A real server and a real client over an in-memory pair. */
async function connect(enable: boolean) {
  const server = new Server({ name: "s", version: "1" }, { capabilities: {} });
  const client = new Client({ name: "c", version: "1" }, { capabilities: {} });
  const enabled = enable
    ? enableElicitation(client, "docs")
    : ({ enabled: false } as ReturnType<typeof enableElicitation>);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return { server, client, enabled };
}

const request = {
  message: "Really overwrite?",
  requestedSchema: {
    type: "object" as const,
    properties: { sure: { type: "boolean" as const, title: "Sure" } },
    required: ["sure"],
  },
};

afterEach(() => setElicitationAsker(undefined));

describe("enableElicitation on a real SDK client", () => {
  it("declares nothing without an asker, so the server sees no elicitation", async () => {
    const { server, enabled } = await connect(true);
    expect(enabled.enabled).toBe(false);
    expect(enabled).toMatchObject({
      reason: expect.stringContaining("ask you"),
    });
    expect(server.getClientCapabilities()?.elicitation).toBeUndefined();
  });

  it("declares form mode and carries the person's answer back to the server", async () => {
    const seen: unknown[] = [];
    setElicitationAsker({
      level: () => "manual",
      ask: async (q) => {
        seen.push(q);
        return { action: "accept", content: { sure: true } };
      },
    });
    const { server, enabled } = await connect(true);
    expect(enabled.enabled).toBe(true);
    expect(server.getClientCapabilities()?.elicitation).toEqual({ form: {} });
    const result = await server.elicitInput(request);
    expect(result).toEqual({ action: "accept", content: { sure: true } });
    expect(seen[0]).toMatchObject({
      server: "docs",
      message: "Really overwrite?",
    });
  });

  it("sends a decline when the person declines", async () => {
    setElicitationAsker({
      level: () => "manual",
      ask: async () => ({ action: "decline" }),
    });
    const { server } = await connect(true);
    expect((await server.elicitInput(request)).action).toBe("decline");
  });

  it("declines an answer that does not match the server's schema", async () => {
    setElicitationAsker({
      level: () => "manual",
      ask: async () => ({ action: "accept", content: { sure: "yes" } }),
    });
    const { server } = await connect(true);
    expect((await server.elicitInput(request)).action).toBe("decline");
  });
});
