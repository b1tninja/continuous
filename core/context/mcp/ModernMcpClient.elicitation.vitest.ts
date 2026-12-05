import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ModernMcpClient,
  MISSING_CLIENT_CAPABILITY_CODE,
} from "./ModernMcpClient";
import { probeServerEra } from "./mcpDiscover";
import {
  elicitationPending,
  setElicitationAsker,
  setElicitationNoticeSink,
  type ElicitationAsker,
  type ElicitationNotice,
} from "./mcpElicitation";
import { resolveInputRequired } from "./mcpMrtr";
import { META_CLIENT_CAPABILITIES } from "./mcpRevision";
import { SDK_NO_TIMEOUT, withPausableDeadline } from "./mcpTimeouts";

/*
  A fake server in the manner of Google's hosted Workspace MCP servers: it
  decides from `_meta["io.modelcontextprotocol/clientCapabilities"]` whether it
  may ask, answers -32021 when it may not, and otherwise asks for an approval
  through `input_required` and finishes the call on the retry.
*/

const APPROVAL = {
  approval_choice: {
    method: "elicitation/create",
    params: {
      mode: "form",
      message: "**Quarterly plan**  \nEdit by you",
      requestedSchema: {
        type: "object",
        required: ["approval_choice"],
        properties: {
          approval_choice: {
            type: "string",
            title: "Allow this?",
            enum: ["ALLOW_ONCE", "ALLOW_TOOL_ALWAYS", "DENY_ONCE"],
            enumNames: ["Allow once", "Always allow this tool", "Don't allow"],
          },
        },
      },
    },
  },
};

function fakeGoogle() {
  const bodies: any[] = [];
  const fetchFn = vi.fn(async (_url: string, init?: any) => {
    const body = JSON.parse(init.body);
    bodies.push(body);
    const reply = (status: number, payload: object) =>
      new Response(
        JSON.stringify({ jsonrpc: "2.0", id: body.id, ...payload }),
        {
          status,
          headers: { "content-type": "application/json" },
        },
      );
    if (body.method === "server/discover") {
      return reply(200, {
        result: {
          supportedVersions: ["2026-07-28"],
          capabilities: { tools: {} },
        },
      });
    }
    if (body.method === "tools/list") {
      return reply(200, { result: { tools: [] } });
    }
    const caps = body.params._meta[META_CLIENT_CAPABILITIES];
    if (!caps?.elicitation) {
      return reply(400, {
        error: {
          code: MISSING_CLIENT_CAPABILITY_CODE,
          message: "This action requires user confirmation",
          data: { requiredCapabilities: { elicitation: { form: {} } } },
        },
      });
    }
    const answer = body.params.inputResponses?.approval_choice;
    if (!answer) {
      return reply(200, {
        result: {
          resultType: "input_required",
          inputRequests: APPROVAL,
          requestState: "opaque-state-1",
        },
      });
    }
    const ok = answer.action === "accept";
    return reply(200, {
      result: {
        resultType: "complete",
        isError: !ok,
        content: [{ type: "text", text: ok ? "done" : "UserDeniedAction" }],
      },
    });
  });
  return { fetchFn, bodies };
}

const client = (fetchFn: any, extra: Record<string, unknown> = {}) =>
  new ModernMcpClient({
    url: "https://docsmcp.googleapis.com/mcp/v1",
    clientInfo: { name: "c", version: "1" },
    discover: { supportedVersions: [], capabilities: {} } as any,
    fetch: fetchFn as any,
    ...extra,
  });

const asking = (answer: object, seen: unknown[] = []): ElicitationAsker => ({
  level: () => "manual",
  ask: async (q) => {
    seen.push(q);
    return answer as any;
  },
});

afterEach(() => {
  setElicitationAsker(undefined);
  setElicitationNoticeSink(undefined);
});

describe("a modern request declares what the host can do, at request time", () => {
  it("sends {} with no asker and form elicitation once one is registered", async () => {
    const { fetchFn, bodies } = fakeGoogle();
    const c = client(fetchFn);
    await c.listTools();
    expect(bodies.at(-1).params._meta[META_CLIENT_CAPABILITIES]).toEqual({});
    // registered after the client was built: still read at the next request
    setElicitationAsker(asking({ action: "decline" }));
    await c.listTools();
    expect(bodies.at(-1).params._meta[META_CLIENT_CAPABILITIES]).toEqual({
      elicitation: { form: {} },
    });
  });

  it("server/discover declares it too", async () => {
    const { fetchFn, bodies } = fakeGoogle();
    setElicitationAsker(asking({ action: "decline" }));
    await probeServerEra({
      url: "https://x.test/mcp",
      clientInfo: { name: "c", version: "1" },
      fetch: fetchFn as any,
    });
    expect(bodies[0].method).toBe("server/discover");
    expect(bodies[0].params._meta[META_CLIENT_CAPABILITIES]).toEqual({
      elicitation: { form: {} },
    });
  });

  it("a caller's own input handler declares it without a host asker", async () => {
    const { fetchFn, bodies } = fakeGoogle();
    const c = client(fetchFn, {
      onInputRequest: async () => ({
        action: "accept",
        content: { approval_choice: "ALLOW_ONCE" },
      }),
    });
    await c.callTool({ name: "t", arguments: {} });
    expect(bodies[0].params._meta[META_CLIENT_CAPABILITIES]).toEqual({
      elicitation: { form: {} },
    });
  });
});

describe("the approval flow against a server that asks", () => {
  it("asks the form, then retries with inputResponses and the exact requestState", async () => {
    const { fetchFn, bodies } = fakeGoogle();
    const seen: any[] = [];
    setElicitationAsker(
      asking(
        { action: "accept", content: { approval_choice: "ALLOW_ONCE" } },
        seen,
      ),
    );
    const out = await client(fetchFn).callTool({
      name: "batch_update",
      arguments: { doc: "d1" },
    });
    expect(out.content[0].text).toBe("done");
    expect(seen).toHaveLength(1);
    expect(seen[0].fields[0]).toMatchObject({
      name: "approval_choice",
      kind: "enum",
      options: [
        { value: "ALLOW_ONCE", label: "Allow once" },
        { value: "ALLOW_TOOL_ALWAYS", label: "Always allow this tool" },
        { value: "DENY_ONCE", label: "Don't allow" },
      ],
    });
    expect(seen[0].server).toBe("docsmcp.googleapis.com");
    const [first, retry] = bodies;
    expect(retry.params.name).toBe("batch_update");
    expect(retry.params.arguments).toEqual({ doc: "d1" });
    expect(retry.params.requestState).toBe("opaque-state-1");
    expect(retry.params.inputResponses).toEqual({
      approval_choice: {
        action: "accept",
        content: { approval_choice: "ALLOW_ONCE" },
      },
    });
    expect(retry.params._meta).toEqual(first.params._meta);
    expect(retry.id).not.toBe(first.id);
  });

  it("shows the configured server name, not the host name, when it is known", async () => {
    const { fetchFn } = fakeGoogle();
    const seen: any[] = [];
    setElicitationAsker(asking({ action: "decline" }, seen));
    await client(fetchFn, { name: "Google Docs" }).callTool({
      name: "t",
      arguments: {},
    });
    expect(seen[0].server).toBe("Google Docs");
  });
});

describe("a refusal for want of the capability is explained", () => {
  it("names the server, the missing capability and what to do, and logs it", async () => {
    const { fetchFn } = fakeGoogle();
    const log: string[] = [];
    const err: any = await client(fetchFn, {
      name: "Google Docs",
      log: (l: string) => log.push(l),
    })
      .callTool({ name: "t", arguments: {} })
      .catch((e) => e);
    expect(err.code).toBe(MISSING_CLIENT_CAPABILITY_CODE);
    expect(err.message).toContain("Google Docs");
    expect(err.message).toContain("elicitation.form");
    expect(err.message).toContain("/mcp/v1self");
    expect(log).toEqual([err.message]);
  });
});

describe("an answer given without asking the person is visible", () => {
  it("a Delegate level declines an approval with no default, says so and logs it", async () => {
    const { fetchFn } = fakeGoogle();
    const notices: ElicitationNotice[] = [];
    const log: string[] = [];
    setElicitationNoticeSink((n) => notices.push(n));
    const seen: unknown[] = [];
    setElicitationAsker({
      ...asking({ action: "accept", content: {} }, seen),
      level: () => "delegate",
    });
    const out = await client(fetchFn, {
      name: "Google Docs",
      log: (l: string) => log.push(l),
    }).callTool({ name: "t", arguments: {} });
    expect(seen).toHaveLength(0);
    expect(out.isError).toBe(true);
    expect(notices).toHaveLength(1);
    expect(notices[0].server).toBe("Google Docs");
    expect(notices[0].text).toContain("declined without asking you");
    expect(notices[0].text).toContain("Delegate");
    expect(log).toEqual([notices[0].text]);
  });

  it("an asker that cancels because nobody saw the form reports why", async () => {
    const { fetchFn } = fakeGoogle();
    const notices: ElicitationNotice[] = [];
    setElicitationNoticeSink((n) => notices.push(n));
    setElicitationAsker({
      level: () => "manual",
      ask: async (q) => {
        q.unasked?.("no chat showed it within 10 seconds, so it was cancelled");
        return { action: "cancel" };
      },
    });
    await client(fetchFn).callTool({ name: "t", arguments: {} });
    expect(notices[0].text).toContain("no chat showed it");
  });

  it("no asker at all: declined, with a notice", async () => {
    const notices: ElicitationNotice[] = [];
    setElicitationNoticeSink((n) => notices.push(n));
    const c = client(fakeGoogle().fetchFn, {
      onInputRequest: undefined,
    });
    // a server that asks although nothing was declared: the handler declines
    const handler = (await import("./mcpElicitation")).elicitationHandler(
      () => "manual",
      undefined,
      "docs",
    );
    const r = await handler("k", APPROVAL.approval_choice as any);
    expect(r).toEqual({ action: "decline" });
    expect(notices[0].text).toContain("no way to show a question");
    expect(c).toBeDefined();
  });
});

describe("an unknown resultType is an error", () => {
  it("rejects it, and still passes complete and absent ones", async () => {
    await expect(
      resolveInputRequired(async () => ({ resultType: "mystery" }), {}),
    ).rejects.toThrow(/unknown resultType "mystery"/);
    await expect(
      resolveInputRequired(async () => ({ resultType: "complete", a: 1 }), {}),
    ).resolves.toEqual({ resultType: "complete", a: 1 });
    await expect(
      resolveInputRequired(async () => ({ a: 1 }), {}),
    ).resolves.toEqual({ a: 1 });
  });
});

describe("the tool-call limit does not run while a form is open", () => {
  it("expires after the limit of waiting on the server", async () => {
    const err: any = await withPausableDeadline(
      40,
      () => false,
      (signal) =>
        new Promise((_, reject) =>
          signal.addEventListener("abort", () => reject(signal.reason)),
        ),
      undefined,
      5,
    ).catch((e) => e);
    expect(err.code).toBe(-32001);
    expect(SDK_NO_TIMEOUT).toBeGreaterThan(60_000);
  });

  it("stands still while a form is pending, and then resumes", async () => {
    let paused = true;
    const started = Date.now();
    setTimeout(() => (paused = false), 120);
    const err: any = await withPausableDeadline(
      40,
      () => paused,
      (signal) =>
        new Promise((_, reject) =>
          signal.addEventListener("abort", () => reject(signal.reason)),
        ),
      undefined,
      5,
    ).catch((e) => e);
    expect(err.code).toBe(-32001);
    // it ran out only after the 120 ms pause, never during it
    expect(Date.now() - started).toBeGreaterThanOrEqual(150);
  });

  it("finishes a slow answer: a form open for longer than the limit", async () => {
    setElicitationAsker({
      level: () => "manual",
      ask: async () => {
        expect(elicitationPending("docs")).toBe(1);
        await new Promise((r) => setTimeout(r, 120));
        return {
          action: "accept",
          content: { approval_choice: "ALLOW_ONCE" },
        };
      },
    });
    const { fetchFn } = fakeGoogle();
    const c = client(fetchFn, { name: "docs" });
    const out = await withPausableDeadline(
      40,
      () => elicitationPending("docs") > 0,
      (signal) =>
        c.callTool({ name: "t", arguments: {} }, undefined, { signal }),
      undefined,
      5,
    );
    expect(out.content[0].text).toBe("done");
    expect(elicitationPending("docs")).toBe(0);
  });

  it("the chat's stop aborts the call", async () => {
    const stop = new AbortController();
    const p = withPausableDeadline(
      10_000,
      () => false,
      (signal) =>
        new Promise((_, reject) =>
          signal.addEventListener("abort", () => reject(new Error("stopped"))),
        ),
      stop.signal,
      5,
    );
    stop.abort();
    await expect(p).rejects.toThrow("stopped");
  });
});
