import { describe, expect, it } from "vitest";
import { COMMAND_LIMITS } from "./commandLimits";
import {
  deputyCallHit,
  unexaminedText,
  type DeputyCallInput,
} from "./deputyCall";
import { deputyTargets } from "./deputyTargets";
import { evaluateToolPolicyWithRules } from "./evaluate";
import { schemaSaysPath } from "./mcpPathSchema";

/**
 * MCP path arguments judged from the tool's own schema (mcpPathSchema.ts),
 * links followed through an injected resolver, and a path inside any root of
 * a multi-root workspace. Fakes only: no file system, no host.
 */
const CWD = "/home/dev/shop";
const call = (over: Partial<DeputyCallInput>) =>
  deputyCallHit({
    toolName: "mcp__files__open",
    parsedArgs: {},
    cwd: CWD,
    home: "/home/dev",
    flavor: "posix",
    mcp: true,
    ...over,
  });

describe("an MCP argument the schema calls a path", () => {
  it("is not read by name alone when it hides under another name", () => {
    expect(call({ parsedArgs: { where: "/etc/passwd" } })).toBeUndefined();
  });

  it.each([
    ["format uri", { where: { type: "string", format: "uri" } }],
    [
      "format uri-reference",
      { where: { type: "string", format: "uri-reference" } },
    ],
    ["format file-uri", { where: { type: "string", format: "file-uri" } }],
    [
      "a path in the description",
      { where: { type: "string", description: "Absolute path to the file" } },
    ],
    [
      "anyOf one branch",
      {
        where: { anyOf: [{ type: "null" }, { type: "string", format: "uri" }] },
      },
    ],
  ])("is judged: %s", (_, properties) => {
    const hit = call({
      parsedArgs: { where: "/etc/passwd" },
      schema: { type: "object", properties },
    });
    expect(hit?.kind).toBe("file-deputy");
    expect(hit?.path).toContain("outside the workspace");
  });

  it("is judged inside an array and a nested object", () => {
    const schema = {
      properties: {
        batch: {
          type: "object",
          properties: {
            targets: {
              type: "array",
              items: { type: "string", format: "uri-reference" },
            },
          },
        },
      },
    };
    expect(
      call({
        parsedArgs: { batch: { targets: ["a.txt", "/etc/hosts"] } },
        schema,
      })?.kind,
    ).toBe("file-deputy");
    expect(
      call({
        parsedArgs: { batch: { targets: ["a.txt", "b/c.txt"] } },
        schema,
      }),
    ).toBeUndefined();
  });

  it("is left alone when the schema says nothing, or the value is a web URL", () => {
    const schema = {
      properties: {
        q: { type: "string", description: "What to look for" },
        link: { type: "string", format: "uri" },
      },
    };
    expect(
      call({
        parsedArgs: { q: "/etc/passwd", link: "https://example.com/a" },
        schema,
      }),
    ).toBeUndefined();
  });

  it("does not take a loose word for a path", () => {
    for (const description of [
      "Query text",
      "A file of results",
      "Name of the repository",
      "How many results",
    ]) {
      expect(schemaSaysPath({ description }), description).toBe(false);
    }
  });

  it("only adds: the name rule still covers a path the schema does not mention", () => {
    expect(
      call({ parsedArgs: { path: "/etc/hosts" }, schema: { properties: {} } })
        ?.kind,
    ).toBe("file-deputy");
  });

  it("is ask-only: the person's own switch still turns it off", () => {
    expect(
      call({
        parsedArgs: { where: "/etc/passwd" },
        schema: { properties: { where: { format: "uri" } } },
        approval: { builtin: { "ask-outside-paths": false } },
      }),
    ).toBeUndefined();
  });

  it("targets list the schema paths and nothing else", () => {
    expect(
      deputyTargets("mcp__x__y", { a: "/x", b: "/y", c: "not a path" }, true, {
        properties: { a: { format: "uri" } },
      })?.paths,
    ).toEqual(["/x"]);
  });
});

/**
 * The schema's word is read wherever the schema describes the value: arrays in
 * arrays, tuples, extra properties, alternatives and references. None of these
 * names is a path by itself, so each case asks on schema evidence alone.
 */
describe("a path the schema marks somewhere other than a plain property", () => {
  const uri = { type: "string", format: "uri-reference" };
  const told = { description: "path to the file" };
  const OUT = "/etc/passwd";

  const forms: [string, Record<string, unknown>, Record<string, unknown>][] = [
    [
      "an array of arrays",
      {
        properties: {
          matrix: { type: "array", items: { type: "array", items: uri } },
        },
      },
      { matrix: [["a.txt"], [OUT]] },
    ],
    [
      "three arrays deep",
      { properties: { cube: { items: { items: { items: uri } } } } },
      { cube: [[["a.txt", OUT]]] },
    ],
    [
      "an array of arrays of objects",
      {
        properties: { rows: { items: { items: { properties: { at: uri } } } } },
      },
      { rows: [[{ at: OUT }]] },
    ],
    [
      "a tuple in items",
      {
        properties: {
          pair: { type: "array", items: [{ type: "number" }, told] },
        },
      },
      { pair: [1, OUT] },
    ],
    [
      "the rest of a tuple",
      {
        properties: {
          pair: { items: [{ type: "number" }], additionalItems: told },
        },
      },
      { pair: [1, 2, OUT] },
    ],
    [
      "prefixItems",
      { properties: { pair: { prefixItems: [{ type: "number" }, told] } } },
      { pair: [1, OUT] },
    ],
    [
      "items after prefixItems",
      {
        properties: { pair: { prefixItems: [{ type: "number" }], items: uri } },
      },
      { pair: [1, 2, OUT] },
    ],
    [
      "additionalProperties",
      { properties: { map: { type: "object", additionalProperties: told } } },
      { map: { anything: OUT } },
    ],
    [
      "additionalProperties of the arguments themselves",
      { type: "object", additionalProperties: uri },
      { anything: OUT },
    ],
    [
      "patternProperties",
      { patternProperties: { "^in_": uri } },
      { in_one: OUT },
    ],
    [
      "an object in anyOf",
      {
        properties: {
          opt: {
            anyOf: [
              { type: "object", properties: { a: { format: "uri" } } },
              { type: "null" },
            ],
          },
        },
      },
      { opt: { a: OUT } },
    ],
    [
      "an object in oneOf under allOf",
      { allOf: [{ oneOf: [{ properties: { a: told } }, { type: "null" }] }] },
      { a: OUT },
    ],
    [
      "a $ref to $defs",
      {
        properties: { loc: { $ref: "#/$defs/Loc" } },
        $defs: { Loc: { type: "object", properties: { a: uri } } },
      },
      { loc: { a: OUT } },
    ],
    [
      "a $ref to definitions that is itself the string",
      {
        properties: { where: { $ref: "#/definitions/Where" } },
        definitions: { Where: told },
      },
      { where: OUT },
    ],
    [
      "a $ref that refers to itself",
      {
        $ref: "#/$defs/Node",
        $defs: {
          Node: { properties: { at: uri, next: { $ref: "#/$defs/Node" } } },
        },
      },
      { next: { next: { next: { at: OUT } } } },
    ],
    [
      "items that are anyOf an object",
      {
        properties: {
          list: { items: { anyOf: [{ properties: { a: uri } }] } },
        },
      },
      { list: [{ a: OUT }] },
    ],
    [
      "then and else",
      { if: { required: ["k"] }, then: { properties: { a: uri } } },
      { a: OUT },
    ],
  ];

  it.each(forms)("is judged under %s", (_, schema, parsedArgs) => {
    const hit = call({ parsedArgs, schema });
    expect(hit?.kind).toBe("file-deputy");
    expect(hit?.path).toBe(`${OUT}, outside the workspace`);
    // The schema is the only evidence: without it the same call is quiet
    expect(call({ parsedArgs })).toBeUndefined();
  });

  it("stays quiet for a path inside the workspace under each form", () => {
    for (const [name, schema, parsedArgs] of forms) {
      const inside = JSON.parse(
        JSON.stringify(parsedArgs).replaceAll(OUT, "src/a.ts"),
      );
      expect(call({ parsedArgs: inside, schema }), name).toBeUndefined();
    }
  });

  it("does not take a sibling of a marked item for a path", () => {
    const schema = {
      properties: { pair: { prefixItems: [told, { type: "string" }] } },
    };
    expect(
      call({ parsedArgs: { pair: ["a.txt", OUT] }, schema }),
    ).toBeUndefined();
    expect(call({ parsedArgs: { pair: [OUT, "x"] }, schema })?.kind).toBe(
      "file-deputy",
    );
  });

  it("ignores a $ref it cannot follow, and a schema that is not one", () => {
    for (const schema of [
      { properties: { loc: { $ref: "https://example.com/s.json" } } },
      { properties: { loc: { $ref: "#/$defs/Missing" } } },
      { properties: { loc: { $ref: 7 } } },
      { properties: [] },
      { properties: { loc: "string" } },
      { anyOf: "x", items: 3 },
    ]) {
      expect(
        call({
          parsedArgs: { loc: { a: OUT }, n: [OUT] },
          schema: schema as never,
        }),
      ).toBeUndefined();
    }
  });

  it("asks when one argument has more alternatives than are joined", () => {
    const realLimits = { ...COMMAND_LIMITS };
    try {
      COMMAND_LIMITS.mcpSchemaAlternatives = 4;
      const many = (n: number) => ({
        properties: {
          opt: {
            anyOf: [
              ...Array.from({ length: n }, () => ({ type: "number" })),
              { properties: { a: uri } },
            ],
          },
        },
      });
      // The node and three alternatives: all four are read
      expect(
        call({ parsedArgs: { opt: { a: OUT } }, schema: many(2) })?.path,
      ).toBe(`${OUT}, outside the workspace`);
      expect(
        call({ parsedArgs: { opt: { a: "x" } }, schema: many(2) }),
      ).toBeUndefined();
      const hit = call({ parsedArgs: { opt: { a: "x" } }, schema: many(40) });
      expect(hit?.kind).toBe("file-deputy");
      expect(hit?.path).toBe(
        unexaminedText("a schema with more than 4 alternatives in one place"),
      );
      // A schema that large which the call never reaches costs nothing
      expect(
        call({ parsedArgs: { q: "x" }, schema: many(40) }),
      ).toBeUndefined();
    } finally {
      Object.assign(COMMAND_LIMITS, realLimits);
    }
  });

  it("reads a wide and deep schema once, however many values use it", () => {
    const schema = {
      properties: {
        rows: { items: { items: { anyOf: [{ type: "null" }, uri] } } },
      },
    };
    const rows = Array.from({ length: 400 }, (_, r) =>
      Array.from({ length: 400 }, (_, c) => (c % 2 ? null : `src/${r}`)),
    );
    const start = Date.now();
    expect(call({ parsedArgs: { rows }, schema })).toBeUndefined();
    rows[399][398] = OUT;
    expect(call({ parsedArgs: { rows }, schema })?.path).toBe(
      `${OUT}, outside the workspace`,
    );
    expect(Date.now() - start).toBeLessThan(5_000);
  });

  it("decides through the evaluator", () => {
    const decide = (parameters: object, parsedArgs: Record<string, unknown>) =>
      evaluateToolPolicyWithRules({
        tool: {
          uri: "mcp://srv",
          originalFunctionName: "write_file",
          function: { name: "write_file", parameters },
        } as never,
        toolName: "srv_write_file",
        basePolicy: "allowedWithoutPermission",
        permissions: undefined,
        parsedArgs,
        cwd: "/repo",
      });
    const nested = {
      type: "object",
      properties: {
        matrix: { type: "array", items: { type: "array", items: uri } },
      },
    };
    const got = decide(nested, { matrix: [[OUT]] });
    expect(got.policy).toBe("allowedWithPermission");
    expect(got.reason).toContain(`${OUT}, outside the workspace`);
    expect(decide(nested, { matrix: [["src/a.ts"]] }).policy).toBe(
      "allowedWithoutPermission",
    );
  });
});

describe("a link followed for an MCP path", () => {
  const resolvePath = (raw: string) =>
    raw === "notes/link.txt"
      ? { path: "/srv/secret/link.txt", withinWorkspace: false }
      : raw === "/etc/alias"
        ? { path: `${CWD}/inside.txt`, withinWorkspace: true }
        : undefined;

  it("asks when the real path leaves the workspace though the text is inside", () => {
    expect(
      call({ parsedArgs: { path: "notes/link.txt" }, resolvePath })?.path,
    ).toContain("/srv/secret/link.txt");
    expect(call({ parsedArgs: { path: "notes/link.txt" } })).toBeUndefined();
  });

  it("never loosens: text outside still asks when the link lands inside", () => {
    expect(
      call({ parsedArgs: { path: "/etc/alias" }, resolvePath })?.kind,
    ).toBe("file-deputy");
  });

  it("a plain inside path stays quiet", () => {
    expect(
      call({ parsedArgs: { path: "a/b.txt" }, resolvePath }),
    ).toBeUndefined();
  });
});

describe("a multi-root workspace", () => {
  const roots = [CWD, "/home/dev/lib"];
  const grep = (path: string, workspaceDirs?: string[]) =>
    deputyCallHit({
      toolName: "grep_search",
      parsedArgs: { query: "x", path },
      cwd: CWD,
      home: "/home/dev",
      flavor: "posix",
      workspaceDirs,
    });

  it("a path in the second root is inside", () => {
    expect(grep("/home/dev/lib/src", roots)).toBeUndefined();
    expect(grep("/home/dev/lib/src")?.kind).toBe("file-deputy");
  });

  it("a path in neither root asks", () => {
    expect(grep("/home/dev/other", roots)?.kind).toBe("file-deputy");
  });

  it("a sibling that shares a name prefix with a root is not inside it", () => {
    expect(grep("/home/dev/library", roots)?.kind).toBe("file-deputy");
  });

  it("glob and a climb to the second root", () => {
    const glob = (pattern: string, dirs?: string[]) =>
      deputyCallHit({
        toolName: "file_glob_search",
        parsedArgs: { pattern },
        cwd: CWD,
        home: "/home/dev",
        flavor: "posix",
        workspaceDirs: dirs,
      });
    expect(glob("/home/dev/lib/**", roots)).toBeUndefined();
    expect(glob("../lib/**", roots)).toBeUndefined();
    expect(glob("../lib/**")?.kind).toBe("file-deputy");
    expect(glob("/etc/**", roots)?.kind).toBe("file-deputy");
  });

  it("the tool's own answer still wins for a built-in file tool", () => {
    expect(
      deputyCallHit({
        toolName: "read_file",
        parsedArgs: { filepath: "/home/dev/lib/a.ts" },
        resolved: { path: "/home/dev/lib/a.ts", withinWorkspace: false },
        cwd: CWD,
        home: "/home/dev",
        flavor: "posix",
        workspaceDirs: roots,
      })?.kind,
    ).toBe("file-deputy");
  });
});
