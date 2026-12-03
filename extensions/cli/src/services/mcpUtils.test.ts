import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import { SseError } from "@modelcontextprotocol/sdk/client/sse.js";
import { StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { describe, expect, it } from "vitest";

import { httpStatusOf, isAuthError } from "./mcpUtils.js";

const sseError = (code: number | undefined, message: string) =>
  new SseError(code, message, {} as ConstructorParameters<typeof SseError>[2]);

describe("httpStatusOf", () => {
  it("reads the status the SDK's transport errors carry", () => {
    expect(httpStatusOf(new StreamableHTTPError(401, "no"))).toBe(401);
    expect(httpStatusOf(sseError(503, "busy"))).toBe(503);
    expect(httpStatusOf(Object.assign(new Error("x"), { status: 401 }))).toBe(
      401,
    );
  });

  it("is undefined when the error carries none", () => {
    expect(httpStatusOf(new Error("401 Unauthorized"))).toBeUndefined();
    expect(
      httpStatusOf(Object.assign(new Error("x"), { code: "ECONNRESET" })),
    ).toBeUndefined();
    expect(httpStatusOf(sseError(undefined, "x"))).toBeUndefined();
    expect(httpStatusOf("401")).toBeUndefined();
    expect(httpStatusOf(null)).toBeUndefined();
    expect(httpStatusOf(undefined)).toBeUndefined();
  });
});

describe("isAuthError", () => {
  it("is true for a 401 response on either transport", () => {
    expect(isAuthError(new StreamableHTTPError(401, "Unauthorized"))).toBe(
      true,
    );
    expect(isAuthError(sseError(401, "Unauthorized"))).toBe(true);
  });

  it("is true for the SDK's UnauthorizedError", () => {
    expect(isAuthError(new UnauthorizedError())).toBe(true);
    expect(isAuthError(new UnauthorizedError("No auth provider"))).toBe(true);
  });

  it("is false for a 405, which is not a request to sign in", () => {
    expect(
      isAuthError(new StreamableHTTPError(405, "Method Not Allowed")),
    ).toBe(false);
    expect(isAuthError(sseError(405, "Method Not Allowed"))).toBe(false);
  });

  it("is false for other statuses, whatever the text says", () => {
    expect(isAuthError(new StreamableHTTPError(500, "upstream said 401"))).toBe(
      false,
    );
    expect(isAuthError(new StreamableHTTPError(403, "Unauthorized"))).toBe(
      false,
    );
    expect(isAuthError(sseError(404, "see ticket 401"))).toBe(false);
  });

  it("does not read a status out of an error's text", () => {
    expect(isAuthError(new Error("401"))).toBe(false);
    expect(isAuthError(new Error("405 Method Not Allowed"))).toBe(false);
    expect(isAuthError(new Error("Unauthorized"))).toBe(false);
    expect(isAuthError(new Error("listening on port 4010"))).toBe(false);
  });

  it("is false for things that are not errors", () => {
    expect(isAuthError(undefined)).toBe(false);
    expect(isAuthError(null)).toBe(false);
    expect(isAuthError("401")).toBe(false);
    expect(isAuthError({ code: "401" })).toBe(false);
  });
});
