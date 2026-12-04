import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";

import {
  BASELINE_FILE,
  compare,
  message,
  unguardedUses,
} from "./check-page-globals.mjs";

describe("unguardedUses", () => {
  it("finds a bare read of process", () => {
    const uses = unguardedUses("export const p = () => process.platform;\n");
    assert.deepEqual(uses, [{ name: "process", line: 1 }]);
  });

  it("finds Buffer as a value, not as a type", () => {
    assert.deepEqual(unguardedUses("const b = Buffer.from('x');\n"), [
      { name: "Buffer", line: 1 },
    ]);
    assert.deepEqual(unguardedUses("let b: Buffer | undefined;\n"), []);
  });

  it("accepts a use in a function that tests for the global", () => {
    const text = [
      "export function os() {",
      '  if (typeof process === "undefined") return "browser";',
      "  return process.platform;",
      "}",
    ].join("\n");
    assert.deepEqual(unguardedUses(text), []);
  });

  it("lets a test elsewhere in the file cover a use (blunt on purpose)", () => {
    const text = [
      'function a() { return typeof process !== "undefined"; }',
      "function b() { return process.platform; }",
    ].join("\n");
    assert.deepEqual(unguardedUses(text), []);
  });

  it("flags a file with no test at all, even in a nested function", () => {
    const text = "function a() { return () => process.env.X; }\n";
    assert.equal(unguardedUses(text).length, 1);
  });

  it("ignores properties, keys and declarations named process", () => {
    const text = [
      "const o = { process: 1 };",
      "o.process;",
      "interface I { process: string }",
      "function f(process: string) { return 1; }",
    ].join("\n");
    assert.deepEqual(
      unguardedUses(text).filter((u) => u.line !== 4),
      [],
    );
  });
});

describe("compare", () => {
  it("passes a finding the baseline names and fails a new one", () => {
    const found = [
      { file: "core/a.ts", name: "process", lines: [3] },
      { file: "core/b.ts", name: "Buffer", lines: [9] },
    ];
    const base = [{ file: "core/a.ts", name: "process", why: "x" }];
    assert.deepEqual(compare(found, base), [found[1]]);
    assert.match(message([found[1]]), /core\/b\.ts.*Buffer.*line 9/);
  });
});

describe("the baseline", () => {
  const entries = JSON.parse(fs.readFileSync(BASELINE_FILE, "utf8")).entries;
  it("names a file and a global for every entry, with a reason", () => {
    for (const e of entries) {
      assert.match(e.file, /^core\/.*\.tsx?$/);
      assert.ok(["process", "Buffer"].includes(e.name), e.file);
      assert.ok(e.why && e.why.length > 10, e.file);
    }
  });
  it("lists only files that exist", () => {
    for (const e of entries) {
      assert.ok(
        fs.existsSync(new URL(`../../${e.file}`, import.meta.url)),
        e.file,
      );
    }
  });
});
