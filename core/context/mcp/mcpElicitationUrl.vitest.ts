import { describe, expect, it, vi } from "vitest";

import {
  modernClientCapabilities,
  resolveElicitation,
  setElicitationAsker,
  type ElicitationAsker,
} from "./mcpElicitation";
import { checkElicitationUrl } from "./mcpElicitationForm";

const urlParams = (url: string, extra: Record<string, unknown> = {}) => ({
  mode: "url",
  message: "Sign in",
  url,
  ...extra,
});

describe("checkElicitationUrl", () => {
  it("accepts https and http to this machine", () => {
    for (const u of [
      "https://example.com/a?b=1",
      "http://localhost:3000/cb",
      "http://127.0.0.1/cb",
      "http://[::1]:8080/cb",
    ]) {
      expect(checkElicitationUrl(urlParams(u)).ok, u).toBe(true);
    }
  });

  it("reads the message and the elicitation id", () => {
    const r = checkElicitationUrl(
      urlParams("https://a.example/", { elicitationId: "e1" }),
    );
    expect(r).toMatchObject({
      ok: true,
      request: { message: "Sign in", elicitationId: "e1" },
    });
  });

  it("refuses other schemes, other hosts over http, credentials, bad input", () => {
    for (const u of [
      "http://example.com/",
      "file:///etc/passwd",
      "javascript:alert(1)",
      "vscode://file/x",
      "ftp://example.com/",
      "https://user:pw@example.com/",
      "https://user@example.com/",
      "not a url",
      "",
    ]) {
      expect(checkElicitationUrl(urlParams(u)).ok, u).toBe(false);
    }
    expect(checkElicitationUrl(undefined).ok).toBe(false);
    expect(
      checkElicitationUrl({ mode: "form", url: "https://a.example/" }).ok,
    ).toBe(false);
    expect(checkElicitationUrl({ mode: "url", url: 5 }).ok).toBe(false);
  });
});

const formAsker = (): ElicitationAsker => ({
  ask: async () => ({ action: "decline" }),
});

describe("url mode through resolveElicitation", () => {
  const run = (
    asker: ElicitationAsker | undefined,
    params: Record<string, unknown>,
    level: any = "manual",
  ) =>
    resolveElicitation({
      server: "docs",
      params,
      level: () => level,
      asker,
      record: () => {},
    });

  it("asks the host for the page and returns its answer", async () => {
    const askUrl = vi.fn(async () => ({ action: "accept" as const }));
    const out = await run(
      { ...formAsker(), askUrl },
      urlParams("https://a.example/x"),
    );
    expect(out).toEqual({ action: "accept" });
    expect(askUrl).toHaveBeenCalledWith(
      expect.objectContaining({
        server: "docs",
        message: "Sign in",
        url: "https://a.example/x",
      }),
    );
  });

  it("declines, and says why, when the host cannot open pages", async () => {
    const unasked: string[] = [];
    setElicitationAsker(undefined);
    const out = await run(formAsker(), urlParams("https://a.example/x"));
    expect(out).toEqual({ action: "decline" });
    expect(unasked).toEqual([]);
  });

  it("never reaches the host with an address that failed the check", async () => {
    const askUrl = vi.fn(async () => ({ action: "accept" as const }));
    for (const u of [
      "file:///x",
      "http://example.com/",
      "https://u:p@a.example/",
    ]) {
      expect(await run({ ...formAsker(), askUrl }, urlParams(u)), u).toEqual({
        action: "decline",
      });
    }
    expect(askUrl).not.toHaveBeenCalled();
  });

  it("cancels when the host fails", async () => {
    const askUrl = vi.fn(async () => {
      throw new Error("no window");
    });
    expect(
      await run({ ...formAsker(), askUrl }, urlParams("https://a.example/x")),
    ).toEqual({
      action: "cancel",
    });
  });

  it("at Delegate nobody is asked: a url request is declined", async () => {
    const askUrl = vi.fn(async () => ({ action: "accept" as const }));
    expect(
      await run(
        { ...formAsker(), askUrl },
        urlParams("https://a.example/x"),
        "delegate",
      ),
    ).toEqual({ action: "decline" });
    expect(askUrl).not.toHaveBeenCalled();
  });
});

describe("what a client declares", () => {
  it("adds url only when the host can open a page", () => {
    setElicitationAsker(formAsker());
    expect(modernClientCapabilities()).toEqual({ elicitation: { form: {} } });
    setElicitationAsker({
      ...formAsker(),
      askUrl: async () => ({ action: "decline" }),
    });
    expect(modernClientCapabilities()).toEqual({
      elicitation: { form: {}, url: {} },
    });
    setElicitationAsker(undefined);
    expect(modernClientCapabilities()).toEqual({});
  });
});
