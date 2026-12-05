import { describe, expect, it } from "vitest";

import {
  answerElicitationWithoutAsking,
  elicitationHandler,
  resolveElicitation,
  type ElicitationAsker,
} from "./mcpElicitation";

const form = (
  properties: Record<string, unknown>,
  required: string[] = [],
) => ({
  mode: "form",
  message: "Which one?",
  requestedSchema: { type: "object", properties, required },
});

describe("answering an MCP elicitation without asking", () => {
  it("accepts with the server's own defaults when every field has one", () => {
    const out = answerElicitationWithoutAsking(
      form({
        region: { type: "string", default: "eu" },
        retries: { type: "number", default: 3 },
        dryRun: { type: "boolean", default: true },
      }),
    );
    expect(out.response).toEqual({
      action: "accept",
      content: { region: "eu", retries: 3, dryRun: true },
    });
    expect(out.note).toContain("server's own defaults");
  });

  it("skips an optional field with no default", () => {
    const out = answerElicitationWithoutAsking(
      form({ a: { type: "string", default: "x" }, b: { type: "string" } }),
    );
    expect(out.response).toEqual({ action: "accept", content: { a: "x" } });
  });

  it("declines a required field with no default, naming it", () => {
    const out = answerElicitationWithoutAsking(
      form({ team: { type: "string" } }, ["team"]),
    );
    expect(out.response).toEqual({ action: "decline" });
    expect(out.note).toContain('"team"');
  });

  it("declines a form that asks for a secret, even with a default", () => {
    for (const field of [
      { password: { type: "string", default: "hunter2" } },
      { api_key: { type: "string", default: "k" } },
      { x: { type: "string", format: "password", default: "k" } },
      { x: { type: "string", title: "Access token", default: "k" } },
    ]) {
      const out = answerElicitationWithoutAsking(form(field));
      expect(out.response, JSON.stringify(field)).toEqual({
        action: "decline",
      });
      expect(out.note).toContain("secret");
    }
  });

  it("declines a form with no fields and a url-mode request", () => {
    expect(answerElicitationWithoutAsking(form({})).response.action).toBe(
      "decline",
    );
    const url = answerElicitationWithoutAsking({
      mode: "url",
      url: "https://example.com/auth",
      message: "Sign in",
    });
    expect(url.response.action).toBe("decline");
    expect(url.note).toContain("page");
  });
});

describe("the handler a modern MCP client uses", () => {
  const request = {
    method: "elicitation/create",
    params: form({ region: { type: "string", default: "eu" } }),
  };

  it("at Delegate answers with the defaults and records it", async () => {
    const notes: string[] = [];
    const handler = elicitationHandler(
      () => "delegate",
      (n) => notes.push(n),
    );
    expect(await handler("k", request)).toEqual({
      action: "accept",
      content: { region: "eu" },
    });
    expect(notes[0]).toContain("Accepted");
  });

  it.each([
    "manual",
    "cautious",
    "automatic",
    "permissive",
    undefined,
  ] as const)(
    "at %s with no asker registered the request is declined",
    async (level) => {
      const handler = elicitationHandler(
        () => level,
        () => {
          throw new Error("must not record");
        },
      );
      expect(await handler("k", request)).toEqual({ action: "decline" });
    },
  );

  it("any other server request is an error", async () => {
    const handler = elicitationHandler(() => "delegate");
    await expect(handler("k", { method: "sampling/create" })).rejects.toThrow(
      /Unsupported/,
    );
  });
});

describe("asking the person through a host's asker", () => {
  const params = form({ team: { type: "string" } }, ["team"]);
  const asker = (
    answer: Awaited<ReturnType<ElicitationAsker["ask"]>> | Error,
    seen: unknown[] = [],
  ): ElicitationAsker => ({
    ask: async (q) => {
      seen.push(q);
      if (answer instanceof Error) throw answer;
      return answer;
    },
  });
  const run = (
    a: ElicitationAsker | undefined,
    level: any = "manual",
    p: any = params,
  ) =>
    resolveElicitation({
      server: "docs",
      params: p,
      level: () => level,
      asker: a,
      record: () => {},
    });

  it("passes the server, message and fields to the asker and returns an accepted answer", async () => {
    const seen: any[] = [];
    const out = await run(
      asker({ action: "accept", content: { team: "core" } }, seen),
    );
    expect(out).toEqual({ action: "accept", content: { team: "core" } });
    expect(seen[0]).toMatchObject({ server: "docs", message: "Which one?" });
    expect(seen[0].fields[0]).toMatchObject({ name: "team", required: true });
  });

  it("passes decline and cancel through", async () => {
    expect(await run(asker({ action: "decline" }))).toEqual({
      action: "decline",
    });
    expect(await run(asker({ action: "cancel" }))).toEqual({
      action: "cancel",
    });
  });

  it("declines an answer that does not fit the schema", async () => {
    expect(await run(asker({ action: "accept", content: {} }))).toEqual({
      action: "decline",
    });
    expect(
      await run(asker({ action: "accept", content: { team: "a", extra: 1 } })),
    ).toEqual({
      action: "decline",
    });
  });

  it("cancels when the asker throws", async () => {
    expect(await run(asker(new Error("closed")))).toEqual({ action: "cancel" });
  });

  it("declines without an asker and in url mode; a form with no fields is a confirmation", async () => {
    expect(await run(undefined)).toEqual({ action: "decline" });
    const never = asker({ action: "accept", content: {} });
    expect(
      await run(never, "manual", { mode: "url", url: "https://x" }),
    ).toEqual({ action: "decline" });
    // No fields: the asker is shown the message and may accept it
    const seen: unknown[] = [];
    const confirm = asker({ action: "accept", content: {} }, seen);
    expect(await run(confirm, "manual", form({}))).toEqual({
      action: "accept",
      content: {},
    });
    expect(seen).toHaveLength(1);
  });

  it("at Delegate never asks: the server's defaults answer", async () => {
    const seen: unknown[] = [];
    const out = await run(
      asker({ action: "accept", content: { team: "x" } }, seen),
      "delegate",
      form({ team: { type: "string", default: "core" } }),
    );
    expect(out).toEqual({ action: "accept", content: { team: "core" } });
    expect(seen).toHaveLength(0);
  });

  it("the asker's own level wins over core's", async () => {
    const seen: unknown[] = [];
    const a = {
      ...asker({ action: "decline" }, seen),
      level: () => "delegate" as const,
    };
    await run(a, "manual", form({ t: { type: "string", default: "d" } }));
    expect(seen).toHaveLength(0);
  });

  it("the handler uses a registered asker at manual levels", async () => {
    const handler = elicitationHandler(
      () => "manual",
      () => {},
      "docs",
      () => asker({ action: "accept", content: { team: "core" } }),
    );
    expect(
      await handler("k", { method: "elicitation/create", params }),
    ).toEqual({
      action: "accept",
      content: { team: "core" },
    });
  });
});
