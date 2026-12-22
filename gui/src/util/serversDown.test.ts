import type { ConfigValidationError } from "@continuedev/config-yaml";
import { describe, expect, it } from "vitest";

import {
  downFor,
  SERVERS_DOWN_NAMES_SHOWN,
  serversDown,
  summarizeServersDown,
  withoutErrorsOfServersDown,
} from "./serversDown";
import { CONFIG_ROUTES } from "./navigation";

const NOW = 1_800_000_000_000;
const MIN = 60_000;

type Status = Parameters<typeof serversDown>[0] extends
  readonly (infer S)[] | undefined
  ? S
  : never;
const status = (
  name: string,
  s: Status["status"],
  extra: Partial<Status> = {},
): Status => ({
  name,
  status: s,
  isProtectedResource: false,
  statusSince: undefined,
  ...extra,
});

describe("serversDown", () => {
  it("is the servers whose connection failed or stopped, and no others", () => {
    const down = serversDown([
      status("ok", "connected"),
      status("failed", "error"),
      status("starting", "connecting"),
      status("signing in", "authenticating"),
      status("off", "disabled"),
      status("never started", "not-connected"),
    ]);
    expect(down.map((d) => d.name)).toEqual(["failed"]);
  });

  it("is nothing for no servers, or for undefined", () => {
    expect(serversDown([])).toEqual([]);
    expect(serversDown(undefined)).toEqual([]);
  });

  it("puts the longest down first, and a server of unknown time last", () => {
    const down = serversDown([
      status("recent", "error", { statusSince: NOW - 5 * MIN }),
      status("unknown", "error"),
      status("oldest", "error", { statusSince: NOW - 90 * MIN }),
    ]);
    expect(down.map((d) => d.name)).toEqual(["oldest", "recent", "unknown"]);
  });

  it("says a server that needs the person to sign in is that", () => {
    const [d] = serversDown([
      status("Atlassian", "error", { isProtectedResource: true }),
    ]);
    expect(d.needsSignIn).toBe(true);
  });
});

describe("downFor", () => {
  it.each([
    [0, "just now"],
    [59_999, "just now"],
    [60_000, "1 min"],
    [5 * MIN, "5 min"],
    [59 * MIN, "59 min"],
    [60 * MIN, "1 h"],
    [130 * MIN, "2 h 10 min"],
    [23 * 60 * MIN + 59 * MIN, "23 h 59 min"],
    [24 * 60 * MIN, "1 day"],
    [3 * 24 * 60 * MIN + 5 * MIN, "3 days"],
  ])("%d ms ago reads %s", (ago, text) => {
    expect(downFor(NOW - ago, NOW)).toBe(text);
  });

  it("says nothing when the time is unknown or in the future", () => {
    expect(downFor(undefined, NOW)).toBe("");
    expect(downFor(NOW + 1_000, NOW)).toBe("");
  });
});

describe("summarizeServersDown", () => {
  const d = (name: string, ago?: number, needsSignIn = false) => ({
    name,
    needsSignIn,
    since: ago === undefined ? undefined : NOW - ago,
  });

  it("is nothing when no server is down", () => {
    expect(summarizeServersDown([], NOW)).toBeUndefined();
  });

  it("names one server and how long, and leads to the MCP servers page", () => {
    const i = summarizeServersDown([d("Datadog", 12 * MIN)], NOW)!;
    expect(i.count).toBe(1);
    expect(i.route).toBe(CONFIG_ROUTES.MCP);
    expect(i.label).toBe(
      "MCP server not connected: Datadog (down 12 min). View MCP servers",
    );
  });

  it("counts several, naming each with its own time", () => {
    const i = summarizeServersDown(
      [d("Datadog", 2 * 60 * MIN), d("Wiz", 3 * MIN)],
      NOW,
    )!;
    expect(i.count).toBe(2);
    expect(i.label).toBe(
      "2 MCP servers not connected: Datadog (down 2 h), Wiz (down 3 min). View MCP servers",
    );
  });

  it("names a few and counts the rest", () => {
    const names = ["A", "B", "C", "D", "E"];
    const i = summarizeServersDown(
      names.map((n) => d(n, MIN)),
      NOW,
    )!;
    expect(i.count).toBe(5);
    expect(i.label).toContain("A (down 1 min), B (down 1 min), C (down 1 min)");
    expect(i.label).toContain(
      ` and ${names.length - SERVERS_DOWN_NAMES_SHOWN} more`,
    );
    expect(i.label).not.toContain("D (");
  });

  it("says just now, and says only down when the time is unknown", () => {
    expect(summarizeServersDown([d("A", 5_000)], NOW)!.label).toContain(
      "A (down just now)",
    );
    expect(summarizeServersDown([d("A")], NOW)!.label).toContain("A (down)");
  });

  it("says a server that needs sign-in needs that, not that it is down", () => {
    const i = summarizeServersDown([d("Atlassian", 10 * MIN, true)], NOW)!;
    expect(i.label).toContain("Atlassian (needs sign-in)");
    expect(i.label).not.toContain("down");
  });
});

describe("withoutErrorsOfServersDown", () => {
  const mcp = (server: string): ConfigValidationError => ({
    fatal: false,
    message: `about ${server}`,
    action: { kind: "openMcpServers", server },
  });
  const plain: ConfigValidationError = { fatal: false, message: "bad yaml" };
  const secret: ConfigValidationError = {
    fatal: false,
    message: "AK not set",
    action: {
      kind: "setSecret",
      secretName: "AK",
      providers: [],
      modelNames: [],
    },
  };
  const down = [{ name: "Datadog", needsSignIn: false, since: undefined }];

  it("takes out the errors of a server that is down", () => {
    expect(withoutErrorsOfServersDown([mcp("Datadog")], down)).toEqual([]);
  });

  it("keeps the errors of a server that is up (a notice about a running server)", () => {
    expect(withoutErrorsOfServersDown([mcp("Wiz")], down)).toEqual([
      mcp("Wiz"),
    ]);
  });

  it("keeps config errors and missing-key errors", () => {
    expect(
      withoutErrorsOfServersDown(
        [plain, secret, mcp("Datadog"), mcp("Wiz")],
        down,
      ),
    ).toEqual([plain, secret, mcp("Wiz")]);
  });

  it("changes nothing when no server is down", () => {
    const errors = [plain, mcp("Datadog")];
    expect(withoutErrorsOfServersDown(errors, [])).toEqual(errors);
  });

  it("keeps undefined as undefined", () => {
    expect(withoutErrorsOfServersDown(undefined, down)).toBeUndefined();
  });

  it("does not change the list it was given", () => {
    const errors = [mcp("Datadog"), plain];
    withoutErrorsOfServersDown(errors, down);
    expect(errors).toHaveLength(2);
  });
});
