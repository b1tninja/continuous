import { describe, expect, it } from "vitest";

import { planMcpServerEntry, tlsOptions } from "./addMcpServer";
import { entryToEditDraft, mergeEditedEntry } from "./editMcpServers";
import { entryToDraft } from "./manageMcpServers";
import { draftToOptions } from "./probeMcpServer";

const remote = {
  name: "keeper",
  transport: "http" as const,
  url: "https://mcp.example.com/mcp",
};

describe("certificate settings of a remote server", () => {
  it("tlsOptions keeps only what was set", () => {
    expect(tlsOptions({})).toEqual({});
    expect(tlsOptions({ useSystemCa: false })).toEqual({ useSystemCa: false });
    expect(tlsOptions({ caBundlePath: "" })).toEqual({});
    expect(tlsOptions({ useSystemCa: true, caBundlePath: "/ca.pem" })).toEqual({
      useSystemCa: true,
      caBundlePath: "/ca.pem",
    });
  });

  it("is written under requestOptions, beside the headers", () => {
    const plan = planMcpServerEntry({
      ...remote,
      headers: [{ name: "X-Team", value: "core", secret: false }],
      useSystemCa: true,
      caBundlePath: "/etc/ca.pem",
    });
    expect(plan.errors).toEqual([]);
    expect(plan.entry.requestOptions).toEqual({
      headers: { "X-Team": "core" },
      useSystemCa: true,
      caBundlePath: "/etc/ca.pem",
    });
  });

  it("writes requestOptions with no headers when only a certificate setting is set", () => {
    const plan = planMcpServerEntry({ ...remote, useSystemCa: false });
    expect(plan.entry.requestOptions).toEqual({ useSystemCa: false });
  });

  it("writes no requestOptions when nothing is set", () => {
    expect(planMcpServerEntry(remote).entry.requestOptions).toBeUndefined();
  });

  it("is read from a saved remote entry for the form and for a test", () => {
    const entry = {
      name: "keeper",
      url: "https://mcp.example.com/mcp",
      requestOptions: {
        useSystemCa: true,
        caBundlePath: ["/a.pem", "/b.pem"],
        verifySsl: true,
      },
    };
    const edit = entryToEditDraft(entry);
    expect(edit.draft).toMatchObject({
      useSystemCa: true,
      caBundlePath: "/a.pem",
    });
    // the two the form shows are not "kept"; the rest are
    expect(edit.keptKeys).toEqual(["requestOptions.verifySsl"]);
    const { draft } = entryToDraft(entry, () => undefined);
    expect(draft).toMatchObject({ useSystemCa: true, caBundlePath: "/a.pem" });
  });

  it("goes to the connection test as requestOptions", () => {
    const withTls = draftToOptions(
      { ...remote, useSystemCa: true, caBundlePath: "/ca.pem" },
      5000,
    ) as { requestOptions?: Record<string, unknown> };
    expect(withTls.requestOptions).toEqual({
      useSystemCa: true,
      caBundlePath: "/ca.pem",
    });
    const withHeader = draftToOptions(
      {
        ...remote,
        headers: [{ name: "X-A", value: "b", secret: false }],
        useSystemCa: false,
      },
      5000,
    ) as { requestOptions?: Record<string, unknown> };
    expect(withHeader.requestOptions).toEqual({
      headers: { "X-A": "b" },
      useSystemCa: false,
    });
    const none = draftToOptions(remote, 5000) as {
      requestOptions?: unknown;
    };
    expect(none.requestOptions).toBeUndefined();
  });
});

describe("saving an edit of a remote server", () => {
  const old = {
    name: "keeper",
    url: "https://mcp.example.com/mcp",
    requestOptions: {
      headers: { "X-Old": "1" },
      useSystemCa: false,
      proxy: "http://proxy:8080",
    },
  };

  it("replaces the shown settings and keeps the others", () => {
    const next = {
      name: "keeper",
      url: "https://mcp.example.com/mcp",
      requestOptions: {
        headers: { "X-New": "2" },
        useSystemCa: true,
        caBundlePath: "/ca.pem",
      },
    };
    expect(mergeEditedEntry(old, next).requestOptions).toEqual({
      proxy: "http://proxy:8080",
      headers: { "X-New": "2" },
      useSystemCa: true,
      caBundlePath: "/ca.pem",
    });
  });

  it("removes a certificate setting the person cleared", () => {
    const next = {
      name: "keeper",
      url: "https://mcp.example.com/mcp",
      requestOptions: { headers: { "X-Old": "1" } },
    };
    expect(mergeEditedEntry(old, next).requestOptions).toEqual({
      proxy: "http://proxy:8080",
      headers: { "X-Old": "1" },
    });
  });

  it("drops requestOptions altogether when nothing is left", () => {
    const only = {
      name: "keeper",
      url: "https://mcp.example.com/mcp",
      requestOptions: { useSystemCa: true },
    };
    const next = { name: "keeper", url: "https://mcp.example.com/mcp" };
    expect(mergeEditedEntry(only, next).requestOptions).toBeUndefined();
  });
});
