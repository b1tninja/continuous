import { describe, expect, it } from "vitest";
import { draftFromForm, formFromDraft, formProblems } from "./mcpDialogForm";

const remote = (url = "https://h.example.com/mcp") =>
  formFromDraft({
    name: "docs",
    transport: "http",
    url,
    headers: [
      {
        name: "Authorization",
        value: "",
        secret: true,
        around: { before: "Bearer ", after: "", variable: "DOCS_KEY" },
      },
    ],
  });

describe("a credential to fill in from a pasted config", () => {
  it("keeps the auth scheme around what is entered, once", () => {
    const form = remote();
    expect(draftFromForm(form).headers).toEqual([
      { name: "Authorization", value: "", secret: true },
    ]);
    form.headers[0].value = "abc123";
    expect(draftFromForm(form).headers?.[0].value).toBe("Bearer abc123");
    form.headers[0].value = "bearer abc123";
    expect(draftFromForm(form).headers?.[0].value).toBe("bearer abc123");
  });

  it("puts an entered argument back in its place, as a secret", () => {
    const form = formFromDraft({
      name: "db",
      transport: "stdio",
      command: "node",
      args: ["s.js", ""],
      secretArgs: [1],
      argsAround: [
        { index: 1, before: "postgres://me:", after: "@db/app", variable: "P" },
      ],
    });
    expect(formProblems(form).args).toBeDefined();
    form.args[1].value = "pw1";
    expect(formProblems(form).args).toBeUndefined();
    expect(draftFromForm(form)).toMatchObject({
      args: ["s.js", "postgres://me:pw1@db/app"],
      secretArgs: [1],
    });
  });

  it("accepts a secret reference in the address, and no other spaces", () => {
    expect(
      formProblems(remote("https://h.example.com/mcp?token=${{ secrets.T }}"))
        .url,
    ).toBeUndefined();
    expect(formProblems(remote("https://h.example.com/a b")).url).toBeDefined();
  });
});
