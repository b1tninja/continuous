import { describe, expect, it } from "vitest";

import {
  coerceAnswer,
  looksLikeSecretField,
  parseElicitationForm,
  validateElicitationContent,
  type ElicitField,
} from "./mcpElicitationForm";

const params = (
  properties: Record<string, unknown>,
  required: string[] = [],
) => ({
  mode: "form",
  message: "Confirm?",
  requestedSchema: { type: "object", properties, required },
});

const field = (over: Partial<ElicitField>): ElicitField => ({
  name: "f",
  title: "F",
  required: false,
  kind: "string",
  ...over,
});

describe("parseElicitationForm", () => {
  it("reads every primitive kind, titles and required", () => {
    const form = parseElicitationForm(
      params(
        {
          name: { type: "string", title: "Name", minLength: 2, maxLength: 5 },
          n: { type: "number", minimum: 1, maximum: 9 },
          i: { type: "integer" },
          ok: { type: "boolean", default: true, description: "d" },
        },
        ["name"],
      ),
    );
    expect(form?.message).toBe("Confirm?");
    expect(form?.fields.map((f) => [f.name, f.kind, f.required])).toEqual([
      ["name", "string", true],
      ["n", "number", false],
      ["i", "integer", false],
      ["ok", "boolean", false],
    ]);
    expect(form?.fields[0]).toMatchObject({
      title: "Name",
      minLength: 2,
      maxLength: 5,
    });
    expect(form?.fields[1]).toMatchObject({
      title: "n",
      minimum: 1,
      maximum: 9,
    });
    expect(form?.fields[3]).toMatchObject({ default: true, description: "d" });
  });

  it("reads enum with names, oneOf with titles, and multi select", () => {
    const form = parseElicitationForm(
      params({
        a: { type: "string", enum: ["x", "y"], enumNames: ["Ex"] },
        b: {
          type: "string",
          oneOf: [{ const: "p", title: "Pee" }, { const: "q" }],
        },
        c: { type: "array", items: { type: "string", enum: ["m", "n"] } },
      }),
    );
    expect(form?.fields[0]).toMatchObject({
      kind: "enum",
      options: [
        { value: "x", label: "Ex" },
        { value: "y", label: "y" },
      ],
    });
    expect(form?.fields[1].options).toEqual([
      { value: "p", label: "Pee" },
      { value: "q", label: "q" },
    ]);
    expect(form?.fields[2]).toMatchObject({ kind: "multienum" });
  });

  it("returns undefined for url mode and a missing schema", () => {
    expect(parseElicitationForm(undefined)).toBeUndefined();
    expect(
      parseElicitationForm({ mode: "url", url: "https://x" }),
    ).toBeUndefined();
    expect(parseElicitationForm({ message: "m" })).toBeUndefined();
  });

  it("a schema with no fields is a confirmation, complete", () => {
    expect(parseElicitationForm(params({}))).toEqual({
      message: "Confirm?",
      fields: [],
      complete: true,
    });
  });

  it("a field it cannot show leaves the message and no fields, incomplete", () => {
    for (const bad of [
      { o: { type: "object" } },
      { a: { type: "array", items: { type: "string" } } },
      { x: { type: ["string", "number"] } },
      { y: { description: "no type and no choices" } },
    ]) {
      expect(parseElicitationForm(params(bad))).toEqual({
        message: "Confirm?",
        fields: [],
        complete: false,
      });
    }
  });

  it("a field with choices and no type is an enum", () => {
    const withEnum = parseElicitationForm(
      params({ c: { enum: ["a", "b"], enumNames: ["A", "B"] } }, ["c"]),
    );
    expect(withEnum?.complete).toBe(true);
    expect(withEnum?.fields[0]).toMatchObject({
      kind: "enum",
      required: true,
      options: [
        { value: "a", label: "A" },
        { value: "b", label: "B" },
      ],
    });
    const oneOf = parseElicitationForm(
      params({ c: { oneOf: [{ const: "x", title: "X" }] } }),
    );
    expect(oneOf?.fields[0]).toMatchObject({ kind: "enum" });
  });

  it("type [x, null] is x", () => {
    const f = parseElicitationForm(
      params({ n: { type: ["integer", "null"], minimum: 1 } }),
    );
    expect(f?.complete).toBe(true);
    expect(f?.fields[0]).toMatchObject({
      kind: "integer",
      required: false,
      minimum: 1,
    });
  });

  it("defaults the message to empty", () => {
    const p = params({ a: { type: "string" } });
    delete (p as Record<string, unknown>).message;
    expect(parseElicitationForm(p)?.message).toBe("");
  });
});

describe("coerceAnswer", () => {
  it("booleans", () => {
    const f = field({ kind: "boolean" });
    expect(coerceAnswer(f, "Yes")).toEqual({ ok: true, value: true });
    expect(coerceAnswer(f, " no ")).toEqual({ ok: true, value: false });
    expect(coerceAnswer(f, "maybe").ok).toBe(false);
  });

  it("numbers: parse, whole, bounds", () => {
    expect(coerceAnswer(field({ kind: "number" }), "2.5")).toEqual({
      ok: true,
      value: 2.5,
    });
    expect(coerceAnswer(field({ kind: "number" }), "abc").ok).toBe(false);
    expect(coerceAnswer(field({ kind: "integer" }), "2.5").ok).toBe(false);
    const b = field({ kind: "integer", minimum: 1, maximum: 3 });
    expect(coerceAnswer(b, "0").ok).toBe(false);
    expect(coerceAnswer(b, "1")).toEqual({ ok: true, value: 1 });
    expect(coerceAnswer(b, "3")).toEqual({ ok: true, value: 3 });
    expect(coerceAnswer(b, "4").ok).toBe(false);
  });

  it("empty: skipped when optional, an error when required", () => {
    expect(coerceAnswer(field({ kind: "number" }), "")).toEqual({
      ok: true,
      value: undefined,
    });
    expect(coerceAnswer(field({ kind: "number", required: true }), "").ok).toBe(
      false,
    );
    expect(coerceAnswer(field({}), "  ")).toEqual({
      ok: true,
      value: undefined,
    });
    expect(coerceAnswer(field({ required: true }), "").ok).toBe(false);
  });

  it("enum by value or label, and multi select", () => {
    const options = [
      { value: "x", label: "Ex" },
      { value: "y", label: "Why" },
    ];
    const e = field({ kind: "enum", options });
    expect(coerceAnswer(e, "Ex")).toEqual({ ok: true, value: "x" });
    expect(coerceAnswer(e, "y")).toEqual({ ok: true, value: "y" });
    expect(coerceAnswer(e, "z").ok).toBe(false);
    const m = field({ kind: "multienum", options });
    expect(coerceAnswer(m, "Ex, y, x")).toEqual({
      ok: true,
      value: ["x", "y"],
    });
    expect(coerceAnswer(m, "Ex, nope").ok).toBe(false);
  });

  it("string length limits", () => {
    const s = field({ minLength: 2, maxLength: 3 });
    expect(coerceAnswer(s, "a").ok).toBe(false);
    expect(coerceAnswer(s, "ab")).toEqual({ ok: true, value: "ab" });
    expect(coerceAnswer(s, "abcd").ok).toBe(false);
  });
});

describe("validateElicitationContent", () => {
  const fields: ElicitField[] = [
    field({ name: "s", kind: "string", required: true }),
    field({ name: "n", kind: "integer", minimum: 1 }),
    field({ name: "b", kind: "boolean" }),
    field({ name: "e", kind: "enum", options: [{ value: "x", label: "X" }] }),
  ];

  it("accepts a sound form, with optional fields left out", () => {
    expect(validateElicitationContent(fields, { s: "hi" })).toBeUndefined();
    expect(
      validateElicitationContent(fields, { s: "hi", n: 2, b: false, e: "x" }),
    ).toBeUndefined();
  });

  it("rejects a missing required field, an extra key and wrong types", () => {
    expect(validateElicitationContent(fields, {})).toContain("required");
    expect(validateElicitationContent(fields, { s: "a", zz: 1 })).toContain(
      "unexpected",
    );
    expect(
      validateElicitationContent(fields, { s: "a", n: "2" }),
    ).toBeDefined();
    expect(validateElicitationContent(fields, { s: "a", n: 0 })).toBeDefined();
    expect(
      validateElicitationContent(fields, { s: "a", b: "true" }),
    ).toBeDefined();
    expect(
      validateElicitationContent(fields, { s: "a", e: "nope" }),
    ).toBeDefined();
    expect(validateElicitationContent(fields, { s: 5 })).toBeDefined();
  });

  it("treats undefined content as empty", () => {
    expect(validateElicitationContent([field({})], undefined)).toBeUndefined();
  });
});

describe("looksLikeSecretField", () => {
  it("reads the name, title and description", () => {
    expect(looksLikeSecretField({ name: "apiToken", title: "T" })).toBe(true);
    expect(
      looksLikeSecretField({
        name: "a",
        title: "A",
        description: "your password",
      }),
    ).toBe(true);
    expect(looksLikeSecretField({ name: "team", title: "Team" })).toBe(false);
  });
});

describe("which fields look like secrets", () => {
  const named = (title: string, name = "f", description?: string) =>
    looksLikeSecretField({ name, title, description });

  it.each([
    ["Password", "password"],
    ["Passphrase", "p"],
    ["API key", "api_key"],
    ["Access token", "access_token"],
    ["Secret", "s"],
    ["Credentials", "c"],
    ["Private key", "k"],
    ["One-time code (OTP)", "otp"],
    ["Your PIN", "pin"],
    ["PIN code", "x"],
    ["2FA code", "x"],
    ["Bearer token", "authToken"],
  ])("%s is a secret", (title, name) => {
    expect(named(title, name)).toBe(true);
  });

  it.each([
    ["Pin a comment", "pin_comment"],
    ["Token count", "token_count"],
    ["Max tokens", "max_tokens"],
    ["Passage", "passage"],
    ["Passenger name", "name"],
    ["Compass direction", "dir"],
    ["Approval", "approval_choice"],
    ["Allow once", "choice"],
  ])("%s is not a secret", (title, name) => {
    expect(named(title, name)).toBe(false);
  });

  it("looks at each of name, title and description on its own", () => {
    expect(named("Comment", "note", "Pin a comment to the top")).toBe(false);
    expect(named("Comment", "note", "Your password")).toBe(true);
  });
});
