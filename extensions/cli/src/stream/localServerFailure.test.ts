import { describe, expect, it } from "vitest";

import { throwIfLocalServerUnreachable } from "./localServerFailure.js";

function refused(host: string, port: number): Error {
  return Object.assign(
    new Error(
      `request to http://${host}:${port}/v1/chat/completions failed, reason: connect ECONNREFUSED ${host}:${port}`,
    ),
    { code: "ECONNREFUSED" },
  );
}

function thrownBy(fn: () => void): Error | undefined {
  try {
    fn();
  } catch (e) {
    return e as Error;
  }
  return undefined;
}

describe("throwIfLocalServerUnreachable", () => {
  it("names the host and port of a refused local connection", () => {
    const original = refused("localhost", 11434);
    const failure = thrownBy(() =>
      throwIfLocalServerUnreachable(original, {
        provider: "ollama",
        apiBase: "http://localhost:11434",
      }),
    );
    expect(failure?.message).toContain("localhost:11434");
    expect(failure?.message).toMatch(/^Could not reach Ollama at /);
    expect(failure?.message).toContain("refused");
    expect((failure as Error & { code?: string }).code).toBe("ECONNREFUSED");
    expect(failure?.cause).toBe(original);
  });

  it("finds the code on the cause of an SDK error", () => {
    const sdk = new Error("Connection error.", {
      cause: refused("127.0.0.1", 8080),
    });
    const failure = thrownBy(() =>
      throwIfLocalServerUnreachable(sdk, {
        provider: "openai",
        apiBase: "http://127.0.0.1:8080/v1",
      }),
    );
    expect(failure?.message).toContain("127.0.0.1:8080");
  });

  it("uses the provider's default address when there is no apiBase", () => {
    const failure = thrownBy(() =>
      throwIfLocalServerUnreachable(refused("localhost", 11434), {
        provider: "ollama",
      }),
    );
    expect(failure?.message).toContain("11434");
  });

  it("leaves a remote host alone", () => {
    expect(() =>
      throwIfLocalServerUnreachable(refused("api.example.com", 443), {
        provider: "openai",
        apiBase: "https://api.example.com/v1",
      }),
    ).not.toThrow();
  });

  it("leaves other errors alone", () => {
    const model = { provider: "ollama", apiBase: "http://localhost:11434" };
    expect(() =>
      throwIfLocalServerUnreachable(new Error("401 Unauthorized"), model),
    ).not.toThrow();
    expect(() =>
      throwIfLocalServerUnreachable(
        Object.assign(new Error("Bad Request"), { status: 400 }),
        model,
      ),
    ).not.toThrow();
    const aborted = new Error("aborted");
    aborted.name = "AbortError";
    expect(() => throwIfLocalServerUnreachable(aborted, model)).not.toThrow();
  });

  it("leaves a connection lost in the middle of a reply to its own message", () => {
    const drop = new Error(
      "The connection closed in the middle of the response, so the reply is incomplete. (Premature close)",
      { cause: refused("localhost", 11434) },
    );
    expect(() =>
      throwIfLocalServerUnreachable(drop, {
        provider: "ollama",
        apiBase: "http://localhost:11434",
      }),
    ).not.toThrow();
  });
});
